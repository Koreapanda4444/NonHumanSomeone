type Saved = { discordEnabled?: boolean; imagesEnabled?: boolean };
const present = (value?: string) => Boolean(value?.trim());
const count = (value?: string) =>
  new Set(
    value
      ?.split(',')
      .map((x) => x.trim())
      .filter(Boolean),
  ).size;
/** Metadata only: neither credentials, endpoint bodies nor account IDs enter the result. */
export function initialDiagnostics(env: NodeJS.ProcessEnv, saved: Saved = {}) {
  const selected = env.TEXT_PROVIDER?.trim() || 'mock';
  const provider = ['mock', 'openai', 'gemini', 'openrouter'].includes(selected)
    ? selected
    : 'unsupported';
  const textConfigured =
    provider === 'mock' ||
    (['openai', 'gemini', 'openrouter'].includes(provider) &&
      present(env[provider.toUpperCase() + '_API_KEY']) &&
      present(env[provider.toUpperCase() + '_MODEL']));
  const enabled = saved.discordEnabled ?? env.DISCORD_ENABLED === 'true';
  const guilds = count(env.DISCORD_ALLOWED_GUILDS),
    channels = count(env.DISCORD_ALLOWED_CHANNELS),
    directUsers = count(env.DISCORD_ALLOWED_DM_USERS);
  const imageSelected = env.IMAGE_PROVIDER?.trim() || 'disabled';
  const imageProvider = ['disabled', 'openai', 'gemini'].includes(imageSelected)
    ? imageSelected
    : 'unsupported';
  const dedicated = env[imageProvider.toUpperCase() + '_IMAGE_API_KEY'];
  const general = env[imageProvider.toUpperCase() + '_API_KEY'];
  const keySource = present(dedicated)
    ? 'dedicated'
    : present(general)
      ? 'same_provider_general'
      : 'missing';
  const imageConfigured =
    ['openai', 'gemini'].includes(imageProvider) &&
    present(env.IMAGE_MODEL) &&
    keySource !== 'missing';
  const imagesEnabled = saved.imagesEnabled ?? env.IMAGE_ENABLED === 'true';
  return {
    text: {
      provider,
      mock: provider === 'mock',
      configured: textConfigured,
      reasons: textConfigured ? [] : ['text_configuration_incomplete'],
    },
    discord: {
      configured: present(env.DISCORD_BOT_TOKEN),
      enabled,
      enabledSource:
        saved.discordEnabled === undefined ? 'environment_initial_value' : 'saved_setting',
      allowlistCounts: { guilds, channels, directUsers },
      reasons: [
        !enabled && 'platform_disabled',
        !present(env.DISCORD_BOT_TOKEN) && 'token_missing',
        !guilds && 'guild_allowlist_empty',
        !channels && 'channel_allowlist_empty',
        !directUsers && 'dm_allowlist_empty',
      ].filter(Boolean),
    },
    images: {
      provider: imageProvider,
      configured: imageConfigured,
      enabled: imagesEnabled,
      keySource,
      enabledSource:
        saved.imagesEnabled === undefined ? 'environment_initial_value' : 'saved_setting',
      reasons: [
        !imagesEnabled && 'global_images_disabled',
        !imageConfigured && 'image_configuration_incomplete',
      ].filter(Boolean),
    },
    settingPriority: {
      persistedSwitches: 'saved values override environment initial values',
      style: ['character', 'global', 'guild', 'room'],
    },
    externalCalls: 0,
  };
}
