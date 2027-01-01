/** The single command surface used by prefix help and manual slash registration. */
export const commandSpecs = [
  {
    name: 'access',
    description: '사용자·역할별 서버·채널 관리 권한 위임',
    usage: '[status|grant|revoke] guild|channel user|role ID [CAPABILITIES ...]',
    access: 'bootstrap manager',
  },
  { name: 'help', description: '명령과 인수·권한 도움말', usage: '[COMMAND]', access: 'everyone' },
  { name: 'status', description: '현재 방의 적용 설정과 상태', usage: '', access: 'everyone' },
  {
    name: 'mode',
    description: '참여 모드·후속 시간·대상·한도',
    usage:
      '[status|OFF|MENTION|CONVERSATION|AUTO|ALWAYS|inherit|server MODE|timeout SECONDS|targets all|targets selected IDs|targets inherit|limits SECONDS ROOM_HOURLY GUILD_HOURLY [CONSECUTIVE]]',
    access: 'read; manager for changes',
  },
  {
    name: 'participation',
    description: '내 자동 참여 허용과 상속',
    usage: '[status|on|off|inherit] [room|guild|global]',
    access: 'self',
  },
  {
    name: 'preference',
    description: '내 대화 선호 관리',
    usage:
      '[status|reset|address TEXT|speech casual|speech polite|speech mixed|jokes on|jokes off|length short|length normal|length rich]',
    access: 'self',
  },
  {
    name: 'reset',
    description: '새 대화 구간과 개인 기억 초기화',
    usage: '',
    access: 'self in DM; manager in guild',
  },
  {
    name: 'memory',
    description: '개인 기억 상태와 초기화',
    usage: '[status|reset]',
    access: 'self in DM',
  },
  { name: 'image', description: '서버 이미지 사용 설정', usage: 'on|off', access: 'manager' },
  {
    name: 'style',
    description: '서버 답장 길이 설정',
    usage: 'short|normal|rich',
    access: 'manager',
  },
  {
    name: 'server',
    description: '서버 답장 중지와 상태',
    usage: 'on|off|status',
    access: 'manager',
  },
  {
    name: 'persona',
    description: '활성 캐릭터와 관계 배정',
    usage: 'ID [up|same|down] 또는 channel ID|inherit',
    access: 'manager',
  },
  { name: 'link', description: '웹 연결 코드 본인 DM 확인', usage: 'CODE', access: 'self in DM' },
  {
    name: 'voice',
    description: '전원 동의 음성 시작·동의·중지·상태',
    usage: 'start|consent|revoke|stop|reconnect|status',
    access: 'participant; manager to start',
  },
] as const;
export function commandHelp(name?: string) {
  const selected = name
    ? commandSpecs.filter((c) => c.name === name.toLowerCase().replace(/^[!/]/, ''))
    : commandSpecs;
  if (!selected.length) return '알 수 없는 명령이야. !help 또는 /help';
  return selected
    .map((c) => `!${c.name} / /${c.name} ${c.usage}\n${c.description} · 권한: ${c.access}`)
    .join('\n');
}
export function slashRegistration() {
  return commandSpecs.map((c) => ({
    name: c.name,
    description: c.description,
    options: c.usage
      ? [
          {
            name: 'arguments',
            description: '텍스트 명령과 같은 인수 · !help ' + c.name,
            type: 3 as const,
            required: false,
            max_length: 2000,
          },
        ]
      : [],
  }));
}
