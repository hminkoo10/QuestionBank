'use client';

import { useCallback, useEffect, useId, useState } from 'react';
import { Brain, CircleCheck, CircleX, RefreshCw, RotateCcw, Sparkles, TriangleAlert } from 'lucide-react';
import { AI_EFFORTS, AI_PROVIDERS, AI_USES, ANSWER_LIMITS, DEFAULT_DAILY_LIMIT, MAX_DAILY_LIMIT, QUESTION_HARD_LENGTH, QUESTION_LENGTH } from '../lib/ai-options.js';
import './ai-assistant.css';

// Where an administrator gets a key for each AI.
const keyPages = {
  anthropic: ['Claude Console', 'https://console.anthropic.com/settings/keys'],
  openai: ['OpenAI Platform', 'https://platform.openai.com/api-keys'],
  gemini: ['Google AI Studio', 'https://aistudio.google.com/apikey'],
};
const modelNotes = {
  'claude-opus-5-5': '가장 정확해요 (기본)',
  'claude-sonnet-5-5': '빠르고 정확해요',
  'claude-haiku-5-5': '가장 빠르고 저렴해요',
  'claude-fable-5-2': '최상위 모델',
};

const formFrom = settings => ({
  enabled: settings.enabled, provider: settings.provider, model: settings.model, baseUrl: settings.baseUrl,
  dailyLimit: String(settings.dailyLimit ?? DEFAULT_DAILY_LIMIT), apiKey: '', clearKey: false,
  ...Object.fromEntries(Object.entries(ANSWER_LIMITS).map(([key, limit]) => [key, String(settings[key] ?? limit.default)])),
  // 0 means no limit; the field then keeps the default, ready for when the limit is switched back on.
  questionLength: String(settings.questionLength || QUESTION_LENGTH.default), questionFree: settings.questionLength === 0,
  uses: Object.fromEntries(Object.entries(AI_USES).map(([use, item]) => [use, {
    model: settings.uses?.[use]?.model ?? '', effort: settings.uses?.[use]?.effort ?? item.effort,
  }])),
});
const useKeys = Object.keys(AI_USES);
const limitKeys = Object.keys(ANSWER_LIMITS);
// What each answer limit does, under its field.
const limitHints = {
  answerLength: '넘으면 답을 거기서 끊어요. 모든 AI에 적용돼요.',
  codeLines: '문항·학생 답안에 이보다 긴 코드가 있으면 그 코드보다 10줄 더 허용해요.',
  answerTokens: 'Claude에만 적용되고, 답하기 전에 생각하는 데 쓰는 토큰도 들어가요(다른 AI는 글자 수로만 끊어요). 모델이 낼 수 있는 최대치보다 크면 답을 받지 못해요.',
};
const units = { answerLength: '자', codeLines: '줄', answerTokens: '토큰' };

export default function AiSettingsPanel({ api, notify }) {
  const id = useId();
  const [saved, setSaved] = useState(null);
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [test, setTest] = useState(null);
  const [models, setModels] = useState(null);
  const [loadError, setLoadError] = useState('');
  const load = useCallback(() => api('/api/admin/ai').then(result => {
    setSaved(result.settings);
    setForm(formFrom(result.settings));
    setLoadError('');
  }).catch(error => setLoadError(error.message || 'AI 설정을 불러오지 못했습니다.')), [api]);
  useEffect(() => { load(); }, [load]);

  if (!form) {
    return <section className="qb-panel qb-people-panel qb-ai-settings"><header><h2>AI 도우미</h2></header>
      {loadError ? <div className="qb-load-error" role="alert"><p>{loadError}</p><button className="qb-button small" onClick={load}>다시 시도</button></div> : <p role="status">AI 설정을 불러오는 중입니다.</p>}
    </section>;
  }

  const provider = AI_PROVIDERS[form.provider];
  const sameProvider = form.provider === saved.provider;
  const keptKey = sameProvider && saved.hasKey && !form.clearKey;
  const keyNeeded = form.provider !== 'compatible';
  const change = (key, value) => {
    setForm(current => ({ ...current, [key]: value }));
    setTest(null);
  };
  const pickProvider = value => setForm(current => ({
    ...current, provider: value, clearKey: false, apiKey: '',
    // Models chosen for each use belong to the provider too.
    uses: Object.fromEntries(useKeys.map(use => [use, { ...current.uses[use], model: value === saved.provider ? saved.uses?.[use]?.model ?? '' : '' }])),
    // A model name belongs to one provider; the saved one comes back when its provider does.
    model: value === saved.provider ? saved.model : AI_PROVIDERS[value].defaultModel ?? '',
    baseUrl: value === 'compatible' ? (saved.provider === 'compatible' ? saved.baseUrl : '') : '',
  }));
  const dirty = JSON.stringify({ ...form, apiKey: form.apiKey.trim() }) !== JSON.stringify(formFrom(saved));
  // The list the provider gave for the AI now chosen (a list for another AI is put aside).
  const loaded = models?.provider === form.provider && (form.provider !== 'compatible' || models.baseUrl === form.baseUrl.trim()) ? models : null;
  const canList = (!keyNeeded || form.apiKey.trim() || (sameProvider && saved.hasKey)) && (form.provider !== 'compatible' || form.baseUrl.trim());
  const suggested = loaded?.list ?? provider.models?.map(model => ({ id: model, name: modelNotes[model] ?? '' })) ?? null;

  async function listModels() {
    const asked = { provider: form.provider, baseUrl: form.baseUrl.trim() };
    setModels({ ...asked, pending: true });
    try {
      const result = await api('/api/admin/ai/models', {
        method: 'POST', body: { ...asked, ...(form.apiKey.trim() ? { apiKey: form.apiKey.trim() } : {}) },
      });
      setModels(result.ok ? { ...asked, list: result.models } : { ...asked, error: result.error });
    } catch (error) {
      setModels({ ...asked, error: error.message });
    }
  }

  async function save(event) {
    event.preventDefault();
    setBusy(true);
    setTest(null);
    try {
      const result = await api('/api/admin/ai', {
        method: 'PUT',
        body: {
          enabled: form.enabled, provider: form.provider, model: form.model.trim(), baseUrl: form.baseUrl.trim(),
          dailyLimit: Number(form.dailyLimit), clearKey: form.clearKey, ...(form.apiKey.trim() ? { apiKey: form.apiKey.trim() } : {}),
          ...Object.fromEntries(limitKeys.map(key => [key, Number(form[key])])),
          questionLength: form.questionFree ? 0 : Number(form.questionLength),
          uses: Object.fromEntries(useKeys.map(use => [use, { model: form.uses[use].model.trim(), effort: form.uses[use].effort }])),
        },
      });
      setSaved(result.settings);
      setForm(formFrom(result.settings));
      notify(result.settings.enabled ? 'AI 도우미 설정을 저장했습니다. 학생 결과 화면에 AI 도우미가 표시됩니다.' : 'AI 도우미 설정을 저장했습니다. AI 도우미는 꺼져 있습니다.');
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function check() {
    setBusy(true);
    setTest({ pending: true });
    try {
      setTest(await api('/api/admin/ai/test', { method: 'POST', body: {} }));
    } catch (error) {
      setTest({ ok: false, error: error.message });
    } finally {
      setBusy(false);
    }
  }

  const keyPage = keyPages[form.provider];
  const defaults = limitKeys.every(key => Number(form[key]) === ANSWER_LIMITS[key].default);
  // Claude writes Korean at roughly one token a letter and thinks first, so it needs room for both.
  const tokensShort = form.provider === 'anthropic' && Number(form.answerTokens) < Number(form.answerLength) * 2;
  const changeUse = (use, key, value) => change('uses', { ...form.uses, [use]: { ...form.uses[use], [key]: value } });
  const usesDefault = useKeys.every(use => !form.uses[use].model && form.uses[use].effort === AI_USES[use].effort);
  return (
    <section className="qb-panel qb-people-panel qb-ai-settings" aria-labelledby={`${id}-title`}>
      <header>
        <h2 id={`${id}-title`}><Sparkles size={19} aria-hidden="true" /> AI 도우미</h2>
        <span className={`qb-status ${saved.enabled ? 'qb-status-active' : 'qb-status-disabled'}`}>{saved.enabled ? '켜짐' : '꺼짐'}</span>
      </header>
      <p className="qb-hint">학생이 시험 결과의 해설 옆에서 문항을 AI에게 물어볼 수 있어요. AI는 정답·해설을 참고해 한국어로 쉽게 풀이합니다.</p>
      <form className="qb-form" onSubmit={save}>
        <label className="qb-ai-switch">
          <input type="checkbox" checked={form.enabled} onChange={event => change('enabled', event.target.checked)} />
          <span><b>AI 도우미 사용</b><small>끄면 학생 화면에서 바로 사라져요.</small></span>
        </label>
        <div className="qb-ai-settings-grid">
          <label>AI 종류
            <select value={form.provider} onChange={event => pickProvider(event.target.value)}>
              {Object.entries(AI_PROVIDERS).map(([key, item]) => <option key={key} value={key}>{item.label}</option>)}
            </select>
          </label>
          <label>모델
            <input value={form.model} onChange={event => change('model', event.target.value)} list={suggested ? `${id}-models` : undefined}
              placeholder={provider.modelHint ?? provider.defaultModel} required={form.enabled} maxLength={120} autoComplete="off" spellCheck="false" />
            {suggested && <datalist id={`${id}-models`}>{suggested.map(model => <option key={model.id} value={model.id}>{model.name}</option>)}</datalist>}
          </label>
        </div>
        <div className="qb-ai-models">
          <button type="button" className="qb-button small" onClick={listModels} disabled={busy || loaded?.pending || !canList}
            title={canList ? undefined : form.provider === 'compatible' ? 'API 주소를 먼저 입력해 주세요' : 'API 키를 먼저 입력해 주세요'}>
            <RefreshCw size={15} aria-hidden="true" className={loaded?.pending ? 'qb-ai-spin' : undefined} /> {loaded?.list ? '모델 목록 다시 불러오기' : '모델 목록 불러오기'}
          </button>
          {loaded?.list && (loaded.list.length
            ? <label className="qb-ai-model-pick"><span className="qb-visually-hidden">불러온 모델에서 고르기</span>
              <select value={loaded.list.some(model => model.id === form.model) ? form.model : ''} onChange={event => event.target.value && change('model', event.target.value)}>
                <option value="">불러온 모델 {loaded.list.length}개에서 고르기</option>
                {loaded.list.map(model => <option key={model.id} value={model.id}>{model.name ? `${model.name} · ${model.id}` : model.id}</option>)}
              </select>
            </label>
            : <span className="qb-hint">이 키로 쓸 수 있는 대화 모델이 없어요.</span>)}
          {loaded?.pending && <span className="qb-hint" role="status">모델 목록을 불러오는 중…</span>}
          {loaded?.error && <span className="qb-ai-models-error" role="alert">{loaded.error}</span>}
        </div>
        <span className="qb-hint">입력한 키{keyNeeded && sameProvider && saved.hasKey ? '(비워 두면 저장된 키)' : ''}로 {provider.label}에서 지금 쓸 수 있는 모델을 불러와요.</span>
        {form.provider === 'anthropic' && <p className="qb-hint">기본은 <code>claude-opus-5-5</code>예요. 더 빠르고 저렴하게 쓰려면 <code>claude-haiku-5-5</code>를 입력하세요.</p>}
        {form.provider === 'compatible' && <label>API 주소
          <input type="url" value={form.baseUrl} onChange={event => change('baseUrl', event.target.value)} placeholder={provider.baseUrlHint} required maxLength={300} autoComplete="off" spellCheck="false" />
          <span className="qb-hint">OpenAI 호환 API의 주소예요. Groq, DeepSeek, OpenRouter, Ollama 등을 쓸 수 있어요. 그림 문항의 그림은 보내지 않아요.</span>
        </label>}
        <label>API 키{!keyNeeded && ' (필요한 경우만)'}
          <input type="password" value={form.apiKey} onChange={event => { change('apiKey', event.target.value); if (event.target.value) change('clearKey', false); }}
            placeholder={keptKey ? `저장된 키 ····${saved.keyEnding} (바꿀 때만 입력)` : 'API 키를 붙여 넣으세요'}
            autoComplete="off" spellCheck="false" maxLength={500} />
          <span className="qb-hint">
            키는 서버에만 저장되고 학생 화면에는 보내지 않아요.
            {!sameProvider && saved.hasKey && ' AI 종류를 바꾸면 그 AI의 키를 새로 넣어야 해요.'}
            {keyPage && <> 키 발급: <a href={keyPage[1]} target="_blank" rel="noreferrer">{keyPage[0]}</a></>}
          </span>
        </label>
        {sameProvider && saved.hasKey && !form.apiKey && <label className="qb-ai-switch qb-ai-switch-small">
          <input type="checkbox" checked={form.clearKey} onChange={event => change('clearKey', event.target.checked)} />
          <span>저장된 키 지우기</span>
        </label>}
        <label className="qb-ai-limit">학생 1명이 하루에 물어볼 수 있는 횟수
          <span><input type="number" inputMode="numeric" min={1} max={MAX_DAILY_LIMIT} step={1} required value={form.dailyLimit} onChange={event => change('dailyLimit', event.target.value)} />번</span>
          <span className="qb-hint">API 요금이 너무 많이 나오지 않게 막아 줘요. 날짜는 한국 시간 자정에 바뀌어요.</span>
        </label>
        <div className="qb-ai-limit qb-ai-question">
          <label htmlFor={`${id}-question`}>학생이 한 번에 보낼 수 있는 질문 글자 수</label>
          <div className="qb-ai-question-row">
            <span><input id={`${id}-question`} type="number" inputMode="numeric" min={QUESTION_LENGTH.min} max={QUESTION_LENGTH.max} step={1}
              required={!form.questionFree} disabled={form.questionFree} value={form.questionLength} onChange={event => change('questionLength', event.target.value)} />자</span>
            <label className="qb-ai-switch qb-ai-switch-small">
              <input type="checkbox" checked={form.questionFree} onChange={event => change('questionFree', event.target.checked)} />
              <span>제한 없음</span>
            </label>
          </div>
          <span className="qb-hint">
            {form.questionFree
              ? `글자 수를 막지 않아요. 다만 한 번에 ${QUESTION_HARD_LENGTH.toLocaleString('ko-KR')}자가 넘는 질문은 서버가 받지 않아요. 긴 질문일수록 API 요금이 많이 나와요.`
              : `넘으면 입력 칸에 글자 수가 빨갛게 보이고, 줄여야 보낼 수 있어요. 기본 ${QUESTION_LENGTH.default.toLocaleString('ko-KR')} · 범위 ${QUESTION_LENGTH.min.toLocaleString('ko-KR')}~${QUESTION_LENGTH.max.toLocaleString('ko-KR')}`}
          </span>
        </div>
        <fieldset className="qb-ai-limits">
          <legend>한 답변의 길이 제한</legend>
          <p className="qb-hint">학생이 긴 코드나 글을 통째로 받아 가지 못하게 답 하나의 길이를 제한해요. 보통 풀이는 몇백 자라 기본값이면 충분해요. 끊긴 답은 AI 사용 기록에 <b>길이 제한</b>으로 남아요.</p>
          <div className="qb-ai-limits-grid">
            {limitKeys.map(key => {
              const limit = ANSWER_LIMITS[key];
              return <label key={key} className="qb-ai-limit">{limit.label}
                <span><input type="number" inputMode="numeric" min={limit.min} max={limit.max} step={1} required value={form[key]} onChange={event => change(key, event.target.value)} />{units[key]}</span>
                <span className="qb-hint">{limitHints[key]} 기본 {limit.default.toLocaleString('ko-KR')} · 범위 {limit.min.toLocaleString('ko-KR')}~{limit.max.toLocaleString('ko-KR')}</span>
              </label>;
            })}
          </div>
          {tokensShort && <p className="qb-ai-limit-note" role="note"><TriangleAlert size={15} aria-hidden="true" />출력 토큰이 글자 수의 두 배보다 적어요. Claude는 한국어 1글자에 대략 1토큰을 쓰고 답하기 전에 생각하는 데도 토큰을 써서, 어려운 질문에서는 답이 글자 수 제한보다 먼저 끊길 수 있어요.</p>}
          {!defaults && <button type="button" className="qb-button small qb-ai-limits-reset" onClick={() => limitKeys.forEach(key => change(key, String(ANSWER_LIMITS[key].default)))}>
            <RotateCcw size={14} aria-hidden="true" /> 기본값으로
          </button>}
        </fieldset>
        <fieldset className="qb-ai-limits qb-ai-uses">
          <legend><Brain size={15} aria-hidden="true" /> 용도별 모델과 생각 깊이</legend>
          <p className="qb-hint">AI가 답을 직접 풀어 내야 하는 곳은 깊게 생각해 정확하게, 이미 있는 정답·해설을 풀어 설명하는 곳은 가볍게 빨리 답해요. 깊게 생각할수록 정확해지지만 답이 늦게 나오고 토큰을 더 써요. 모델을 비워 두면 위의 모델을 써요.</p>
          {useKeys.map(use => {
            const item = AI_USES[use];
            return <div key={use} className="qb-ai-use">
              <div className="qb-ai-use-title"><b>{item.label}</b><span className="qb-hint">{item.hint}</span></div>
              <div className="qb-ai-use-fields">
                <label>모델
                  <input value={form.uses[use].model} onChange={event => changeUse(use, 'model', event.target.value)} list={suggested ? `${id}-models` : undefined}
                    placeholder={form.model ? `${form.model} (기본)` : '위의 모델'} maxLength={120} autoComplete="off" spellCheck="false" />
                </label>
                <label>생각 깊이
                  <select value={form.uses[use].effort} onChange={event => changeUse(use, 'effort', event.target.value)}>
                    {Object.entries(AI_EFFORTS).map(([key, label]) => <option key={key} value={key}>{label}{key === item.effort ? ' (권장)' : ''}</option>)}
                  </select>
                </label>
              </div>
            </div>;
          })}
          <p className="qb-hint">{form.provider === 'anthropic'
            ? 'Claude 최신 모델은 늘 생각한 뒤 답해요. 생각 깊이로 얼마나 깊게 생각할지 정해요(Opus 5.5 기본: 보통).'
            : '다른 AI는 생각하는 모델(예: gpt-5, gemini-2.5-pro)일 때만 적용되고, 매우 높음·최대는 높음으로 보내요. 생각하지 않는 모델에는 생각 깊이 없이 물어봐요.'}</p>
          {!usesDefault && <button type="button" className="qb-button small qb-ai-limits-reset" onClick={() => change('uses', formFrom({}).uses)}>
            <RotateCcw size={14} aria-hidden="true" /> 기본값으로
          </button>}
        </fieldset>
        <div className="qb-actions">
          <button className="qb-button primary" disabled={busy || !dirty}>저장</button>
          <button type="button" className="qb-button" onClick={check} disabled={busy || dirty || !(saved.model && (saved.hasKey || saved.provider === 'compatible'))}
            title={dirty ? '먼저 저장해 주세요' : undefined}>연결 확인</button>
          {dirty && <span className="qb-hint qb-ai-unsaved">저장하지 않은 변경이 있어요</span>}
        </div>
        {test && <div className={`qb-ai-test${test.pending ? '' : test.ok ? ' qb-ai-test-ok' : ' qb-ai-test-fail'}`} role={test.pending ? 'status' : test.ok ? 'status' : 'alert'}>
          {test.pending ? 'AI에 연결하는 중입니다…'
            : test.ok ? <><CircleCheck size={17} aria-hidden="true" /><span><b>연결되었습니다</b> · {test.seconds}초{test.reply && <><br /><small>AI 답: {test.reply}</small></>}<TestModels models={test.models} /></span></>
              : <><CircleX size={17} aria-hidden="true" /><span><b>연결하지 못했습니다</b><br /><small>{test.error}</small><TestModels models={test.models} /></span></>}
        </div>}
      </form>
      <AiWarnings api={api} notify={notify} />
    </section>
  );
}

// Each model the uses ask, when there is more than one.
function TestModels({ models }) {
  if (!models || models.length < 2) return null;
  return <ul className="qb-ai-test-models">
    {models.map(item => <li key={item.model} className={item.ok ? undefined : 'qb-ai-test-failed'}>
      {item.ok ? <CircleCheck size={13} aria-hidden="true" /> : <CircleX size={13} aria-hidden="true" />}
      <span><code>{item.model}</code> · {item.uses.join(', ')}{item.ok ? ` · ${item.seconds}초` : <><br />{item.error}</>}</span>
    </li>)}
  </ul>;
}

const timeFormat = new Intl.DateTimeFormat('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Seoul' });

// Who asked the helper about things other than studying: their warnings so far, and who is
// blocked for today. Clearing lifts the block at once.
function AiWarnings({ api, notify }) {
  const id = useId();
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState(null);
  const load = useCallback(() => api('/api/admin/ai/warnings')
    .then(result => setState(result))
    .catch(error => setState({ error: error.message || '경고 목록을 불러오지 못했습니다.' })), [api]);
  useEffect(() => { load(); }, [load]);

  async function clear(person) {
    setBusy(person.userId);
    try {
      setState(await api(`/api/admin/ai/warnings/${person.userId}`, { method: 'DELETE' }));
      notify(person.blocked ? `${person.name} 님의 차단을 풀고 경고를 지웠습니다.` : `${person.name} 님의 경고를 지웠습니다.`);
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(null);
    }
  }

  return <section className="qb-ai-warnings" aria-labelledby={`${id}-title`}>
    <h3 id={`${id}-title`}><TriangleAlert size={17} aria-hidden="true" /> 공부와 관계없는 질문 경고</h3>
    <p className="qb-hint">AI가 공부와 관계없는 질문이라고 판단하면 답하지 않고 경고를 줘요. 경고는 날짜가 바뀌어도 쌓이고, {state?.limit ?? 3}번째 경고를 받으면 그날 하루 AI 도우미를 쓸 수 없어요(다음 날 경고 0회부터 다시 시작). 잘못 받은 경고는 지워 줄 수 있어요.</p>
    {!state ? <p className="qb-hint" role="status">불러오는 중…</p>
      : state.error ? <div className="qb-load-error" role="alert"><p>{state.error}</p><button className="qb-button small" onClick={load}>다시 시도</button></div>
        : !state.warnings.length ? <p className="qb-ai-warnings-empty">경고를 받은 사용자가 없어요.</p>
          : <ul className="qb-ai-warnings-list">
            {state.warnings.map(person => <li key={person.userId}>
              <div>
                <b>{person.name}</b> <span className="qb-hint">{person.username}</span>
                <span className={`qb-ai-warn-badge${person.blocked ? ' qb-ai-warn-blocked' : ''}`}>{person.blocked ? '오늘 사용 차단' : `경고 ${person.warnings}/${state.limit}`}</span>
                <small>지금까지 경고 {person.total}회 · 마지막 {timeFormat.format(new Date(person.warnedAt))}</small>
                {person.lastQuestion && <q title="마지막으로 경고를 받은 질문">{person.lastQuestion}</q>}
              </div>
              <button type="button" className="qb-button small" disabled={busy === person.userId} onClick={() => clear(person)}>{person.blocked ? '차단 풀기' : '경고 지우기'}</button>
            </li>)}
          </ul>}
  </section>;
}
