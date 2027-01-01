import { REST, Routes, ApplicationCommandOptionType } from 'discord.js';
if (process.env.DISCORD_REGISTER_COMMANDS !== 'true')
  throw Error('Explicit DISCORD_REGISTER_COMMANDS=true required');
const token = process.env.DISCORD_BOT_TOKEN,
  appId = process.env.DISCORD_APPLICATION_ID;
const guilds = (process.env.DISCORD_ALLOWED_GUILDS ?? '').split(',').filter(Boolean);
if (!token || !appId || !guilds.length)
  throw Error('Test application token ID and allowlisted guilds required');
const rest = new REST().setToken(token);
const commands = [
  'help',
  'status',
  'mode',
  'participation',
  'preference',
  'reset',
  'memory',
  'image',
  'style',
  'server',
  'persona',
  'link',
  'voice',
].map((name) => ({
  name,
  description: `NHS ${name}`,
  options: [
    {
      name: 'arguments',
      description: '명령 인수',
      type: ApplicationCommandOptionType.String,
      required: false,
    },
  ],
}));
for (const guild of guilds)
  await rest.put(Routes.applicationGuildCommands(appId, guild), { body: commands });
console.log('Registered designated test-guild commands');
