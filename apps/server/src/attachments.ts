import type { IncomingEvent } from '../../../packages/core/src/types.js';
import type { Room } from '../../../packages/core/src/ports.js';
import type { MediaService } from '../../../packages/storage/src/media.js';
export async function prepareAttachments(
  media: MediaService,
  event: IncomingEvent,
  actor: string,
  room: Room,
  vision: boolean,
  signal?: AbortSignal,
): Promise<{
  text: string;
  media: { mime: string; data: string }[];
  issues: { index: number; reason: string }[];
  blocked?: string;
}> {
  const blocked = (issues: { index: number; reason: string }[]) => ({
    text: '',
    media: [],
    issues,
    blocked: issues.map((x) => `첨부 ${x.index}: ${x.reason}`).join('\n'),
  });
  if (event.attachmentIssues?.length) return blocked(event.attachmentIssues);
  if (event.attachments.length > 5)
    return blocked([{ index: 0, reason: '파일은 최대 5개까지 첨부할 수 있어.' }]);
  const issues: { index: number; reason: string }[] = [];
  let total = 0,
    images = 0;
  for (const [i, a] of event.attachments.entries()) {
    signal?.throwIfAborted();
    try {
      const m = media.metadata(actor, a.id);
      if (m.roomId !== room.id) throw Error('scope');
      if (a.mime !== m.mime) {
        issues.push({ index: i + 1, reason: '표시 형식과 실제 형식이 일치하지 않아.' });
        continue;
      }
      total += m.size;
      if (m.mime.startsWith('image/')) {
        images++;
        if (!['image/png', 'image/jpeg', 'image/webp'].includes(m.mime))
          issues.push({ index: i + 1, reason: '이 이미지 형식은 대화 모델 입력을 지원하지 않아.' });
        if (!vision)
          issues.push({
            index: i + 1,
            reason: '현재 모델은 이미지 지원이 설정되지 않았어. 파일은 모델로 보내지 않았어.',
          });
      }
    } catch {
      issues.push({ index: i + 1, reason: '파일이 만료됐거나 접근할 수 없어.' });
    }
  }
  if (total > 20 * 1024 * 1024)
    issues.push({ index: 0, reason: '전체 파일은 20 MiB 이하여야 해.' });
  if (images > 4) issues.push({ index: 0, reason: '이미지는 최대 4장이야.' });
  if (issues.length) return blocked(issues);
  let text = '';
  const output: { mime: string; data: string }[] = [];
  for (const [i, a] of event.attachments.entries()) {
    signal?.throwIfAborted();
    try {
      const { media: m, bytes } = await media.read(actor, a.id);
      signal?.throwIfAborted();
      if (m.roomId !== room.id || m.mime !== a.mime) throw Error('scope');
      if (m.mime === 'text/plain')
        text += `\nAttachment ${i + 1} (${JSON.stringify(m.name)}): ${bytes.toString('utf8').slice(0, 5000)}`;
      else if (m.mime.startsWith('image/')) {
        output.push({ mime: m.mime, data: bytes.toString('base64') });
        text += `\nImage ${output.length}: attachment ${i + 1}, name ${JSON.stringify(m.name)}. Preserve this order when interpreting the user's question.`;
      } else
        text += `\nAttachment ${i + 1} (${JSON.stringify(m.name)}, ${m.mime}): available for download; contents have not been parsed.`;
    } catch {
      signal?.throwIfAborted();
      issues.push({
        index: i + 1,
        reason: '파일이 만료됐거나 내용 형식이 일치하지 않거나 접근 권한이 바뀌었어.',
      });
    }
  }
  for (const [i, a] of event.attachments.entries())
    try {
      if (media.metadata(actor, a.id).roomId !== room.id) throw Error('scope');
    } catch {
      issues.push({ index: i + 1, reason: '파일 접근 권한이 바뀌었어.' });
    }
  signal?.throwIfAborted();
  return issues.length ? blocked(issues) : { text: text.slice(0, 8000), media: output, issues: [] };
}
