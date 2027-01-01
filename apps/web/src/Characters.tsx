import { Attachment } from './Attachment.js';
import type { ModelEntry } from '../../../packages/core/src/models.js';
import { useEffect, useRef, useState } from 'react';
import { api, uploadFile, errorText, type User } from './api.js';
import { mayManageRoom, type Room } from './Workspace.js';
import type { Character } from '../../../packages/core/src/characters.js';
type Record = Character & { revision: number; active: boolean; characterId?: string };
const blank = (): Character => ({
  id: '',
  name: '새 캐릭터',
  aliases: [],
  fictionalBirthday: '',
  hobbies: [],
  likes: [],
  dislikes: [],
  values: [],
  background: '',
  interests: [],
  conflicts: [],
  traits: {
    energy: 50,
    playfulness: 50,
    empathy: 50,
    curiosity: 50,
    initiative: 40,
    expression: 50,
    honesty: 50,
    shyness: 50,
    volatility: 50,
    confidence: 50,
    sociability: 50,
    seriousness: 50,
  },
  style: { speech: 'casual', length: 'normal', emoji: 10, address: '', relation: 'same' },
  presentation: { avatarMediaId: null, defaultVoice: '' },
  language: { expressions: [], avoid: [], replyHabits: [] },
  rating: 0,
  examples: [],
});
const definition = (c: Record): Character => ({
  id: c.characterId ?? c.id,
  name: c.name,
  aliases: c.aliases,
  fictionalBirthday: c.fictionalBirthday,
  hobbies: c.hobbies,
  likes: c.likes,
  dislikes: c.dislikes,
  values: c.values,
  background: c.background,
  interests: c.interests,
  conflicts: c.conflicts,
  traits: c.traits,
  style: c.style,
  presentation: c.presentation,
  models: c.models,
  language: c.language,
  rating: c.rating,
  examples: c.examples,
});
const labels = {
  energy: '활발함',
  playfulness: '장난기',
  empathy: '공감 표현',
  curiosity: '호기심',
  initiative: '적극성',
  expression: '감정 표현',
  honesty: '솔직함',
  shyness: '낯가림',
  volatility: '감정 기복',
  confidence: '자신감',
  sociability: '친화력',
  seriousness: '진지함',
};
export function CharactersPage({
  user,
  room,
  onAssigned,
}: {
  user: User;
  room?: Room;
  onAssigned: () => void;
}) {
  const [importReview, setImportReview] = useState<{
    document: unknown;
    baseRevision: number;
    changes: { path: string; before: unknown; after: unknown }[];
  }>();
  const [list, setList] = useState<Record[]>([]),
    [draft, setDraft] = useState<Character>(),
    [interestsText, setInterestsText] = useState(''),
    [conflictsText, setConflictsText] = useState(''),
    [editing, setEditing] = useState(false),
    [revisions, setRevisions] = useState<Record[]>([]),
    [compare, setCompare] = useState<Record>(),
    [preview, setPreview] = useState(''),
    [comparisonPreview, setComparisonPreview] = useState(''),
    [comparisonError, setComparisonError] = useState(''),
    [snapshotQuestion, setSnapshotQuestion] = useState(''),
    [editingRevision, setEditingRevision] = useState<number>(),
    [question, setQuestion] = useState('오늘은 무엇을 해볼까?'),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [busy, setBusy] = useState(false),
    [cloneId, setCloneId] = useState(''),
    [replacement, setReplacement] = useState(''),
    [usage, setUsage] = useState<{ name: string; id: string }[]>([]);
  const owner = user.role === 'owner';
  const [models, setModels] = useState<ModelEntry[]>([]),
    [routes, setRoutes] = useState<{ [key: string]: string }>({}),
    [voices, setVoices] = useState<string[]>([]),
    [baseline, setBaseline] = useState<Character>();
  const editorEpoch = useRef(0),
    profileUpload = useRef<AbortController | undefined>(undefined),
    previewAbort = useRef<AbortController | undefined>(undefined),
    importAbort = useRef<AbortController | undefined>(undefined);
  function closeEditor() {
    editorEpoch.current++;
    profileUpload.current?.abort();
    previewAbort.current?.abort();
    setDraft(undefined);
  }
  function resetDraft() {
    if (!baseline) return;
    setDraft(structuredClone(baseline));
    setInterestsText(baseline.interests.join(', '));
    setConflictsText(baseline.conflicts.join(', '));
    setError('');
  }
  useEffect(() => {
    const abort = new AbortController();
    void api<{ voices?: string[] }>('/voice/status', 'GET', undefined, abort.signal)
      .then((v) => setVoices(v.voices ?? []))
      .catch(() => {});
    if (owner)
      void Promise.all([
        api<{ models: ModelEntry[] }>('/admin/models', 'GET', undefined, abort.signal),
        api<{ [key: string]: string }>('/admin/models/routes', 'GET', undefined, abort.signal),
      ])
        .then(([m, r]) => {
          setModels(m.models);
          setRoutes(r);
        })
        .catch((e) => {
          if (!abort.signal.aborted) setError(errorText(e));
        });
    return () => {
      abort.abort();
      profileUpload.current?.abort();
      previewAbort.current?.abort();
      importAbort.current?.abort();
    };
  }, [owner]);
  const load = () => {
    void api<Record[]>('/characters')
      .then(setList)
      .catch((e) => setError(errorText(e)));
  };
  useEffect(load, []);
  function open(c: Record) {
    editorEpoch.current++;
    profileUpload.current?.abort();
    const epoch = editorEpoch.current;
    setEditingRevision(c.revision);
    setBaseline(structuredClone(definition(c)));
    setDraft(definition(c));
    setInterestsText(c.interests.join(', '));
    setConflictsText(c.conflicts.join(', '));
    setEditing(true);
    setPreview('');
    setComparisonPreview('');
    setComparisonError('');
    setSnapshotQuestion('');
    setCompare(undefined);
    setError('');
    void api<Record[]>(`/characters/${c.id}/revisions`)
      .then((value) => {
        if (epoch === editorEpoch.current) setRevisions(value);
      })
      .catch((e) => {
        if (epoch === editorEpoch.current) setError(errorText(e));
      });
    void api<{ name: string; id: string }[]>(`/characters/${c.id}/usage`)
      .then((value) => {
        if (epoch === editorEpoch.current) setUsage(value);
      })
      .catch(() => {
        if (epoch === editorEpoch.current) setUsage([]);
      });
  }
  async function action(path: string, method: string, body?: unknown) {
    setBusy(true);
    setError('');
    try {
      const result = await api(path, method, body);
      load();
      return result;
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  async function save() {
    if (!draft) return;
    const epoch = editorEpoch.current;
    const result = await action(
      editing ? '/characters/' + draft.id + '?expectedRevision=' + editingRevision : '/characters',
      editing ? 'PATCH' : 'POST',
      draft,
    );
    if (result && epoch === editorEpoch.current) {
      setNotice('새 버전을 저장했어요.');
      closeEditor();
    }
  }
  async function sample(compareBoth = false) {
    if (!draft || busy) return;
    const epoch = editorEpoch.current,
      abort = new AbortController(),
      fixedQuestion = question,
      definition = structuredClone(draft),
      comparisonRevision = compareBoth ? compare?.revision : undefined;
    previewAbort.current?.abort();
    previewAbort.current = abort;
    setBusy(true);
    setError('');
    setPreview('');
    setComparisonPreview('');
    setComparisonError('');
    setSnapshotQuestion(fixedQuestion);
    try {
      const result = await api<{ text: string; comparison?: { text?: string; error?: string } }>(
        `/characters/${draft.id || 'heesu'}/preview`,
        'POST',
        {
          text: fixedQuestion,
          character: definition,
          clientRequestId: crypto.randomUUID(),
          ...(comparisonRevision ? { comparisonRevision } : {}),
        },
        abort.signal,
      );
      if (epoch !== editorEpoch.current || abort.signal.aborted) return;
      setPreview(result.text);
      setComparisonPreview(result.comparison?.text ?? '');
      setComparisonError(result.comparison?.error ?? '');
    } catch (e) {
      if (!abort.signal.aborted && epoch === editorEpoch.current) setError(errorText(e));
    } finally {
      if (previewAbort.current === abort) {
        previewAbort.current = undefined;
        setBusy(false);
      }
    }
  }
  function downloadCharacter(id: string, revision?: number) {
    void api(
      '/characters/' + id + '/export' + (revision === undefined ? '' : '?revision=' + revision),
    )
      .then((bundle) => {
        const url = URL.createObjectURL(
            new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' }),
          ),
          a = document.createElement('a');
        a.href = url;
        a.download = id + (revision === undefined ? '' : '.v' + revision) + '.nhs-character.json';
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      })
      .catch((e) => setError(errorText(e)));
  }
  const update = <K extends keyof Character>(key: K, value: Character[K]) =>
    setDraft((c) => (c ? { ...c, [key]: value } : c));
  return (
    <section className="panel feature-page">
      <div className="toolbar">
        <div>
          <span className="eyebrow">CHARACTERS</span>
          <h1>캐릭터 보관함</h1>
        </div>
        {owner && (
          <button
            className="primary"
            disabled={busy}
            onClick={() => {
              editorEpoch.current++;
              profileUpload.current?.abort();
              const fresh = blank();
              setBaseline(structuredClone(fresh));
              setDraft(fresh);
              setInterestsText('');
              setConflictsText('');
              setEditing(false);
              setRevisions([]);
              setCompare(undefined);
              setUsage([]);
            }}
          >
            ＋ 캐릭터 만들기
          </button>
        )}
      </div>
      <p>성격과 말투를 조합하고, 새 버전을 미리 확인해 보세요.</p>
      {notice && <p role="status">{notice}</p>}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {owner && (
        <section className="card">
          <label>
            캐릭터 JSON 가져오기
            <input
              type="file"
              accept="application/json,.json"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                importAbort.current?.abort();
                setImportReview(undefined);
                if (!file) return;
                if (file.size > 100000) {
                  setError('파일은 100KB 이하여야 해요.');
                  return;
                }
                importAbort.current?.abort();
                const abort = new AbortController();
                importAbort.current = abort;
                setError('');
                void file
                  .text()
                  .then((text) => {
                    abort.signal.throwIfAborted();
                    return api<NonNullable<typeof importReview>>(
                      '/characters/import/review',
                      'POST',
                      JSON.parse(text),
                      abort.signal,
                    );
                  })
                  .then((value) => {
                    if (!abort.signal.aborted) setImportReview(value);
                  })
                  .catch((e) => {
                    if (!abort.signal.aborted) setError(errorText(e));
                  });
              }}
            />
          </label>
          {importReview && (
            <>
              <p>
                현재 버전 {importReview.baseRevision} · 변경 {importReview.changes.length}건.
                대화·기억과 파일 자산은 가져오지 않아요.
              </p>
              <ul>
                {importReview.changes.map((c) => (
                  <li key={c.path}>
                    {c.path}: {JSON.stringify(c.before)} → {JSON.stringify(c.after)}
                  </li>
                ))}
              </ul>
              <button
                disabled={busy}
                onClick={() => {
                  void action('/characters/import', 'POST', {
                    document: importReview.document,
                    expectedRevision: importReview.baseRevision,
                  }).then((result) => {
                    if (result) {
                      setImportReview(undefined);
                      setNotice('캐릭터 설정을 가져왔어요.');
                    }
                  });
                }}
              >
                검토한 설정 가져오기
              </button>
            </>
          )}
        </section>
      )}
      <div className="character-grid">
        {list.map((c) => (
          <article className="card" key={c.id}>
            <div className="toolbar">
              <div className="avatar small-avatar">
                <span>{c.name.slice(0, 1)}</span>
                {c.presentation.avatarMediaId && (
                  <img
                    src={'/api/v1/characters/' + c.id + '/avatar?revision=' + c.revision}
                    alt=""
                    onError={(e) => {
                      e.currentTarget.style.display = 'none';
                    }}
                  />
                )}
              </div>
              <div>
                <h2>{c.name}</h2>
                <span className="muted">
                  {c.id} · v{c.revision} · {c.active ? '활성' : '비활성'}
                </span>
              </div>
            </div>
            <p>{c.background}</p>
            <div className="toolbar">
              {c.interests.map((i) => (
                <span className="tag" key={i}>
                  {i}
                </span>
              ))}
            </div>
            <div className="toolbar spaced">
              {owner && (
                <button
                  onClick={() => {
                    downloadCharacter(c.id);
                  }}
                >
                  설정 내보내기
                </button>
              )}
              <button disabled={busy} onClick={() => open(c)}>
                {owner ? '편집 · 미리보기' : '설정 · 미리보기'}
              </button>
              {room && mayManageRoom(user, room) && c.active && (
                <button
                  onClick={() => {
                    void api(`/rooms/${room.id}/settings`, 'PATCH', { characterId: c.id })
                      .then(() => {
                        onAssigned();
                        setNotice('현재 방에 배정했어요.');
                      })
                      .catch((e) => setError(errorText(e)));
                  }}
                >
                  현재 방에 배정
                </button>
              )}
            </div>
          </article>
        ))}
      </div>
      {draft && (
        <section className="card editor">
          <div className="toolbar">
            <h2>{editing ? '캐릭터 편집' : '새 캐릭터'}</h2>
            <button onClick={closeEditor}>닫기</button>
            <button disabled={busy || !owner} onClick={resetDraft}>
              변경 취소
            </button>
          </div>
          <fieldset disabled={!owner || busy}>
            <div className="form-grid">
              <label>
                고유 ID
                <input
                  value={draft.id}
                  disabled={editing}
                  pattern="[a-z][a-z0-9-]*"
                  onChange={(e) => update('id', e.target.value)}
                />
              </label>
              <label>
                표시 이름
                <input value={draft.name} onChange={(e) => update('name', e.target.value)} />
              </label>
            </div>
            <label>
              기본 음성 프리셋
              <select
                aria-label="기본 음성 프리셋"
                value={draft.presentation.defaultVoice}
                onChange={(e) =>
                  update('presentation', { ...draft.presentation, defaultVoice: e.target.value })
                }
              >
                <option value="">서버 기본 음성</option>
                {voices.map((voice) => (
                  <option key={voice} value={voice}>
                    {voice}
                  </option>
                ))}
                {draft.presentation.defaultVoice &&
                  !voices.includes(draft.presentation.defaultVoice) && (
                    <option value={draft.presentation.defaultVoice}>
                      {draft.presentation.defaultVoice} · 현재 서버 미지원
                    </option>
                  )}
              </select>
              <small>서버에 등록된 합성 음성 프리셋만 표시해요.</small>
            </label>
            <label>
              프로필 이미지
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                disabled={!room}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file || !room) return;
                  if (
                    !['image/png', 'image/jpeg', 'image/webp'].includes(file.type) ||
                    file.size > 10 * 1024 * 1024
                  ) {
                    setError('프로필은 PNG·JPEG·WebP, 10 MiB 이하만 가능해요.');
                    return;
                  }
                  const epoch = editorEpoch.current,
                    abort = new AbortController();
                  profileUpload.current?.abort();
                  profileUpload.current = abort;
                  setBusy(true);
                  void uploadFile(room.id, file, abort.signal)
                    .then((asset) => {
                      if (abort.signal.aborted || epoch !== editorEpoch.current) {
                        void api('/media/' + asset.id, 'DELETE').catch(() => {});
                        return;
                      }
                      setDraft((current) =>
                        current
                          ? {
                              ...current,
                              presentation: { ...current.presentation, avatarMediaId: asset.id },
                            }
                          : current,
                      );
                    })
                    .catch((e) => {
                      if (!abort.signal.aborted && epoch === editorEpoch.current)
                        setError(errorText(e));
                    })
                    .finally(() => {
                      if (profileUpload.current === abort) {
                        profileUpload.current = undefined;
                        setBusy(false);
                      }
                    });
                }}
              />
            </label>
            {draft.presentation.avatarMediaId && (
              <Attachment
                key={draft.presentation.avatarMediaId}
                file={{
                  id: draft.presentation.avatarMediaId,
                  mime: 'image/png',
                  name: '프로필 이미지',
                }}
                compact
              />
            )}
            <fieldset>
              <legend>이미지 외형 설정 (캐릭터 버전에 함께 저장)</legend>
              {(['features', 'outfit', 'palette', 'style'] as const).map((key) => (
                <label key={key}>
                  {{ features: '외형', outfit: '의상', palette: '색감', style: '표현 스타일' }[key]}
                  <textarea
                    value={draft.presentation.appearance?.[key] ?? ''}
                    maxLength={key === 'features' ? 1000 : key === 'palette' ? 300 : 500}
                    onChange={(e) =>
                      update('presentation', {
                        ...draft.presentation,
                        appearance: {
                          features: '',
                          outfit: '',
                          palette: '',
                          style: '',
                          ...draft.presentation.appearance,
                          [key]: e.target.value,
                        },
                      })
                    }
                  />
                </label>
              ))}
              <p className="muted">
                가상 캐릭터 묘사에만 사용해요. 실제 이미지의 일관성은 생성 결과를 확인해야 평가할 수
                있어요.
              </p>
            </fieldset>
            {draft.presentation.avatarMediaId && (
              <button
                onClick={() =>
                  update('presentation', { ...draft.presentation, avatarMediaId: null })
                }
              >
                기본 프로필 표시
              </button>
            )}
            <label>
              가상 생일 (MM-DD)
              <input
                value={draft.fictionalBirthday}
                onChange={(e) => update('fictionalBirthday', e.target.value)}
                placeholder="05-16"
              />
            </label>
            {(
              [
                ['aliases', '별명'],
                ['hobbies', '취미'],
                ['likes', '선호'],
                ['dislikes', '비선호'],
                ['values', '가치관'],
              ] as const
            ).map(([key, label]) => (
              <label key={key}>
                {label} · 쉼표로 구분
                <input
                  value={draft[key].join(',')}
                  onChange={(e) => update(key, e.target.value ? e.target.value.split(',') : [])}
                />
              </label>
            ))}
            {(
              [
                ['expressions', '선택형 말버릇'],
                ['avoid', '피할 표현'],
              ] as const
            ).map(([key, label]) => (
              <label key={key}>
                {label} · 쉼표로 구분
                <input
                  value={draft.language[key].join(',')}
                  onChange={(e) =>
                    update('language', {
                      ...draft.language,
                      [key]: e.target.value ? e.target.value.split(',') : [],
                    })
                  }
                />
              </label>
            ))}
            <label>
              답변 습관
              <select
                value={draft.language.replyHabits[0] ?? ''}
                onChange={(e) =>
                  update('language', {
                    ...draft.language,
                    replyHabits: e.target.value
                      ? [e.target.value as Character['language']['replyHabits'][number]]
                      : [],
                  })
                }
              >
                <option value="">상황에 맞게</option>
                <option value="answer_first">답부터</option>
                <option value="acknowledge_first">짧은 공감부터</option>
                <option value="avoid_questions">역질문 최소화</option>
              </select>
            </label>
            <label>
              배경
              <textarea
                rows={3}
                value={draft.background}
                onChange={(e) => update('background', e.target.value)}
              />
            </label>
            <div className="form-grid">
              <label>
                관심사 · 쉼표로 구분
                <input
                  value={interestsText}
                  onChange={(e) => {
                    setInterestsText(e.target.value);
                    update(
                      'interests',
                      e.target.value
                        .split(',')
                        .map((x) => x.trim())
                        .filter(Boolean),
                    );
                  }}
                />
              </label>
              <label>
                설정 충돌 방지 · 쉼표로 구분
                <input
                  value={conflictsText}
                  onChange={(e) => {
                    setConflictsText(e.target.value);
                    update(
                      'conflicts',
                      e.target.value
                        .split(',')
                        .map((x) => x.trim())
                        .filter(Boolean),
                    );
                  }}
                />
              </label>
            </div>
            <fieldset>
              <legend>작업별 모델 재정의</legend>
              <p className="muted">
                이 캐릭터의 새 버전에 적용해요. 선택하지 않으면 서버 기본값을 상속해요.
              </p>
              <div className="form-grid">
                {(['text', 'classification', 'summary', 'extraction'] as const).map((task) => (
                  <label key={task}>
                    {
                      {
                        text: '일반 대화',
                        classification: '참여 판단',
                        summary: '요약',
                        extraction: '기억 추출',
                      }[task]
                    }{' '}
                    모델
                    <select
                      aria-label={task + ' 작업 모델'}
                      value={draft.models?.[task] ?? ''}
                      onChange={(e) => {
                        const next = { ...draft.models };
                        if (e.target.value) next[task] = e.target.value;
                        else delete next[task];
                        update('models', Object.keys(next).length ? next : undefined);
                      }}
                    >
                      <option value="">서버 상속 · {routes[task] ?? '기본값'}</option>
                      {(task === 'summary' || task === 'extraction') && (
                        <option value="local">로컬 규칙 · 모델 호출 없음</option>
                      )}
                      {models
                        .filter((m) => m.enabled && m.family === 'text' && m.tasks.includes(task))
                        .map((m) => (
                          <option value={m.id} key={m.id}>
                            {m.id} · {m.provider} / {m.modelId}
                          </option>
                        ))}
                      {draft.models?.[task] &&
                        draft.models[task] !== 'local' &&
                        !models.some(
                          (m) =>
                            m.enabled && m.tasks.includes(task) && m.id === draft.models?.[task],
                        ) && (
                          <option value={draft.models[task]}>
                            {draft.models[task]} · 사용할 수 없는 설정
                          </option>
                        )}
                    </select>
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="form-grid">
              {(Object.keys(labels) as (keyof typeof labels)[]).map((key) => (
                <div className="trait-control" key={key}>
                  <label>
                    {labels[key]} · {draft.traits[key]}
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={draft.traits[key]}
                      onChange={(e) =>
                        update('traits', { ...draft.traits, [key]: Number(e.target.value) })
                      }
                    />
                  </label>
                  <label className="trait-number">
                    수치
                    <input
                      aria-label={labels[key] + ' 수치'}
                      type="number"
                      min={0}
                      max={100}
                      step={1}
                      value={draft.traits[key]}
                      aria-invalid={
                        draft.traits[key] < 0 ||
                        draft.traits[key] > 100 ||
                        !Number.isInteger(draft.traits[key])
                      }
                      onChange={(e) =>
                        update('traits', { ...draft.traits, [key]: Number(e.target.value) })
                      }
                    />
                  </label>
                  {(draft.traits[key] < 0 ||
                    draft.traits[key] > 100 ||
                    !Number.isInteger(draft.traits[key])) && (
                    <small className="error">0–100 정수를 입력해 주세요.</small>
                  )}
                </div>
              ))}
            </div>
            <div className="form-grid">
              <label>
                말투
                <select
                  value={draft.style.speech}
                  onChange={(e) =>
                    update('style', {
                      ...draft.style,
                      speech: e.target.value as Character['style']['speech'],
                    })
                  }
                >
                  <option value="casual">반말</option>
                  <option value="polite">존댓말</option>
                  <option value="mixed">혼합</option>
                </select>
              </label>
              <label>
                문장 길이
                <select
                  value={draft.style.length}
                  onChange={(e) =>
                    update('style', {
                      ...draft.style,
                      length: e.target.value as Character['style']['length'],
                    })
                  }
                >
                  <option value="short">짧게</option>
                  <option value="normal">보통</option>
                  <option value="rich">자세히</option>
                </select>
              </label>
              <label>
                명시한 호칭
                <input
                  value={draft.style.address}
                  onChange={(e) => update('style', { ...draft.style, address: e.target.value })}
                />
              </label>
              <label>
                캐릭터와의 나이 관계
                <select
                  value={draft.style.relation}
                  onChange={(e) =>
                    update('style', {
                      ...draft.style,
                      relation: e.target.value as Character['style']['relation'],
                    })
                  }
                >
                  <option value="up">캐릭터가 연상</option>
                  <option value="same">동갑</option>
                  <option value="down">캐릭터가 연하</option>
                </select>
              </label>
              <label>
                이모지 빈도 · {draft.style.emoji}
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={draft.style.emoji}
                  onChange={(e) =>
                    update('style', { ...draft.style, emoji: Number(e.target.value) })
                  }
                />
              </label>
              <label>
                표현 상한
                <select
                  value={draft.rating}
                  onChange={(e) => update('rating', Number(e.target.value) as Character['rating'])}
                >
                  {[0, 12, 15, 17].map((r) => (
                    <option value={r} key={r}>
                      {r === 0 ? '전체' : r}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <h3>예시 대화</h3>
            {draft.examples.map((sample, i) => (
              <div className="form-grid card" key={i}>
                <label>
                  상황
                  <select
                    value={sample.scenario}
                    onChange={(e) =>
                      update(
                        'examples',
                        draft.examples.map((x, j) =>
                          j === i
                            ? {
                                ...x,
                                scenario: e.target
                                  .value as Character['examples'][number]['scenario'],
                              }
                            : x,
                        ),
                      )
                    }
                  >
                    <option value="greeting">인사</option>
                    <option value="chat">잡담</option>
                    <option value="question">질문</option>
                    <option value="serious">진지한 대화</option>
                  </select>
                </label>
                <label>
                  사용자
                  <input
                    value={sample.user}
                    onChange={(e) =>
                      update(
                        'examples',
                        draft.examples.map((x, j) =>
                          j === i ? { ...x, user: e.target.value } : x,
                        ),
                      )
                    }
                  />
                </label>
                <label>
                  캐릭터
                  <textarea
                    value={sample.assistant}
                    onChange={(e) =>
                      update(
                        'examples',
                        draft.examples.map((x, j) =>
                          j === i ? { ...x, assistant: e.target.value } : x,
                        ),
                      )
                    }
                  />
                </label>
                <button
                  onClick={() =>
                    update(
                      'examples',
                      draft.examples.filter((_, j) => j !== i),
                    )
                  }
                >
                  예시 삭제
                </button>
              </div>
            ))}
            <button
              onClick={() =>
                update('examples', [
                  ...draft.examples,
                  { scenario: 'chat', user: '', assistant: '' },
                ])
              }
            >
              예시 추가
            </button>
            <button className="primary" disabled={busy} onClick={() => void save()}>
              새 버전 저장
            </button>
          </fieldset>
          <hr className="divider" />
          <h3>샘플 대화 미리보기</h3>
          <p className="muted">
            실제 방의 대화·기억·감정·예약을 바꾸지 않아요. 미리보기 작업 1건, 두 버전 비교 작업
            2건이며 오류 수정·재시도는 추가 호출을 사용할 수 있어요. 공급자 비용과 사용량·한도에
            포함돼요.
          </p>
          <label>
            미리보기 입력 예시
            <select
              aria-label="미리보기 입력 예시"
              value=""
              onChange={(e) => {
                if (e.target.value) setQuestion(e.target.value);
              }}
            >
              <option value="">직접 입력 / 예시 선택</option>
              <option value="안녕! 오늘 어떻게 지냈어?">인사</option>
              <option value="새 게임 구조를 어떻게 나눌까?">작업 질문</option>
              <option value="오늘 실수해서 속상해.">진지한 대화</option>
              <option value="ㅋㅋ 그 얘기 재미있네">가벼운 반응</option>
            </select>
          </label>
          <label>
            질문
            <input value={question} onChange={(e) => setQuestion(e.target.value)} />
          </label>
          <button disabled={busy || !draft.id} onClick={() => void sample()}>
            미리보기
          </button>
          {busy && previewAbort.current && (
            <button onClick={() => previewAbort.current?.abort()}>미리보기 취소</button>
          )}
          {snapshotQuestion && (
            <p className="preview-question">이번 비교의 고정 입력: {snapshotQuestion}</p>
          )}
          {preview && <div className="preview-response">편집 중 설정: {preview}</div>}
          {comparisonError && <p role="alert">{comparisonError}</p>}
          {editing && (
            <>
              <hr className="divider" />
              <label>
                이전 버전 비교
                <select
                  value={compare?.revision ?? ''}
                  onChange={(e) =>
                    setCompare(revisions.find((r) => r.revision === Number(e.target.value)))
                  }
                >
                  <option value="">버전 선택</option>
                  {revisions.map((r) => (
                    <option value={r.revision} key={r.revision}>
                      v{r.revision}
                    </option>
                  ))}
                </select>
              </label>
              {compare && (
                <>
                  <button disabled={busy} onClick={() => void sample(true)}>
                    같은 질문으로 두 버전 비교
                  </button>
                  {comparisonPreview && (
                    <div className="preview-response">선택한 버전: {comparisonPreview}</div>
                  )}
                  <table>
                    <thead>
                      <tr>
                        <th>설정</th>
                        <th>선택한 버전</th>
                        <th>편집 중</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(Object.keys(draft) as (keyof Character)[]).map((key) => (
                        <tr key={key}>
                          <th>{key}</th>
                          <td>
                            <pre>{JSON.stringify(compare[key], null, 2)}</pre>
                          </td>
                          <td>
                            <pre>{JSON.stringify(draft[key], null, 2)}</pre>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {owner && (
                    <button
                      disabled={busy}
                      onClick={() => downloadCharacter(draft.id, compare.revision)}
                    >
                      선택한 버전 내보내기
                    </button>
                  )}
                  {owner && (
                    <button
                      disabled={busy}
                      onClick={() => {
                        void action(`/characters/${draft.id}/restore`, 'POST', {
                          revision: compare.revision,
                          expectedRevision: editingRevision,
                        }).then((result) => {
                          if (result) closeEditor();
                        });
                      }}
                    >
                      이 버전을 새 버전으로 복원
                    </button>
                  )}
                </>
              )}
              {owner && (
                <>
                  <label>
                    복제할 새 ID
                    <input value={cloneId} onChange={(e) => setCloneId(e.target.value)} />
                  </label>
                  <button
                    disabled={!cloneId || busy}
                    onClick={() =>
                      void action(`/characters/${draft.id}/clone`, 'POST', {
                        id: cloneId,
                        revision: compare?.revision ?? editingRevision,
                      }).then((result) => {
                        if (result) setNotice('선택한 저장 버전의 설정만 복제했어요.');
                      })
                    }
                  >
                    선택한 저장 버전 설정만 복제
                  </button>
                  <h3>비활성화</h3>
                  <p className="muted">
                    사용 중인 방: {usage.length}개. 사용 중인 경우 대체 캐릭터가 필요해요.
                  </p>
                  {usage.map((r) => (
                    <span className="tag" key={r.id}>
                      {r.name}
                    </span>
                  ))}
                  <label>
                    대체 캐릭터
                    <select value={replacement} onChange={(e) => setReplacement(e.target.value)}>
                      <option value="">선택 안 함</option>
                      {list
                        .filter((c) => c.active && c.id !== draft.id)
                        .map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                    </select>
                  </label>
                  <button
                    disabled={busy}
                    onClick={() => {
                      void action(
                        `/characters/${draft.id}${replacement ? '?replacement=' + encodeURIComponent(replacement) : ''}`,
                        'DELETE',
                      ).then((result) => {
                        if (result) closeEditor();
                      });
                    }}
                  >
                    비활성화
                  </button>
                </>
              )}
            </>
          )}
        </section>
      )}
    </section>
  );
}
