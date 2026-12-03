'use client';

import { useCallback, useEffect, useId, useState } from 'react';
import { CircleCheck, CircleX, Sparkles } from 'lucide-react';
import { AI_PROVIDERS, DEFAULT_DAILY_LIMIT, MAX_DAILY_LIMIT } from '../lib/ai-options.js';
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
});

export default function AiSettingsPanel({ api, notify }) {
  const id = useId();
  const [saved, setSaved] = useState(null);
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [test, setTest] = useState(null);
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
    // A model name belongs to one provider; the saved one comes back when its provider does.
    model: value === saved.provider ? saved.model : AI_PROVIDERS[value].defaultModel ?? '',
    baseUrl: value === 'compatible' ? (saved.provider === 'compatible' ? saved.baseUrl : '') : '',
  }));
  const dirty = JSON.stringify({ ...form, apiKey: form.apiKey.trim() }) !== JSON.stringify(formFrom(saved));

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
            <input value={form.model} onChange={event => change('model', event.target.value)} list={provider.models ? `${id}-models` : undefined}
              placeholder={provider.modelHint ?? provider.defaultModel} required={form.enabled} maxLength={120} autoComplete="off" spellCheck="false" />
            {provider.models && <datalist id={`${id}-models`}>{provider.models.map(model => <option key={model} value={model}>{modelNotes[model]}</option>)}</datalist>}
          </label>
        </div>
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
        <div className="qb-actions">
          <button className="qb-button primary" disabled={busy || !dirty}>저장</button>
          <button type="button" className="qb-button" onClick={check} disabled={busy || dirty || !(saved.model && (saved.hasKey || saved.provider === 'compatible'))}
            title={dirty ? '먼저 저장해 주세요' : undefined}>연결 확인</button>
          {dirty && <span className="qb-hint qb-ai-unsaved">저장하지 않은 변경이 있어요</span>}
        </div>
        {test && <div className={`qb-ai-test${test.pending ? '' : test.ok ? ' qb-ai-test-ok' : ' qb-ai-test-fail'}`} role={test.pending ? 'status' : test.ok ? 'status' : 'alert'}>
          {test.pending ? 'AI에 연결하는 중입니다…'
            : test.ok ? <><CircleCheck size={17} aria-hidden="true" /><span><b>연결되었습니다</b> · {test.seconds}초{test.reply && <><br /><small>AI 답: {test.reply}</small></>}</span></>
              : <><CircleX size={17} aria-hidden="true" /><span><b>연결하지 못했습니다</b><br /><small>{test.error}</small></span></>}
        </div>}
      </form>
    </section>
  );
}
