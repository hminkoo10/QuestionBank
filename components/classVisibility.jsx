import { Globe, LockKeyhole, UserRoundCheck } from 'lucide-react';

// open: anyone joins at once. public: listed, a teacher approves each request. private: invitations only.
export const visibilityOptions = [
  { value: 'open', label: '공개', icon: Globe, description: '누구나 클래스 찾기에서 보고 바로 참여합니다.' },
  { value: 'public', label: '일부 공개', icon: UserRoundCheck, description: '클래스 찾기에 보이고, 선생님이 가입 신청을 승인하면 참여합니다.' },
  { value: 'private', label: '비공개', icon: LockKeyhole, description: '클래스 찾기에 보이지 않고, 초대로만 참여합니다.' },
];

export function visibilityOf(value) {
  return visibilityOptions.find(option => option.value === value) ?? visibilityOptions[2];
}

export function VisibilityCaption({ value }) {
  const { label, icon: Icon } = visibilityOf(value);
  return <><Icon size={13} aria-hidden="true" /> {label}</>;
}

export function VisibilityField({ defaultValue = 'private' }) {
  return (
    <fieldset className="qb-visibility">
      <legend>공개 범위</legend>
      {visibilityOptions.map(({ value, label, icon: Icon, description }) => (
        <label key={value}>
          <input type="radio" name="visibility" value={value} defaultChecked={value === defaultValue} />
          <span><b><Icon size={15} aria-hidden="true" />{label}</b><small>{description}</small></span>
        </label>
      ))}
    </fieldset>
  );
}
