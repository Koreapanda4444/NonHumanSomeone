import { restoreBackup, verifyBackup } from '../packages/storage/src/backup.js';
const argument = (name: string) =>
  process.argv.find((a) => a.startsWith('--' + name + '='))?.slice(name.length + 3);
const directory = argument('from'),
  destination = argument('to'),
  latestJournal = argument('latest-journal'),
  latestHead = argument('latest-head');
if (!directory || !latestJournal || !latestHead)
  throw Error('--from, --latest-journal and --latest-head are required');
if (process.argv.includes('--verify')) {
  const result = await verifyBackup(directory, latestJournal, latestHead);
  console.log(
    JSON.stringify({
      verified: true,
      files: result.manifest.files.length,
      restrictions: result.replay.length,
    }),
  );
} else {
  if (!destination) throw Error('--to must name a new empty data directory');
  console.log(
    JSON.stringify(await restoreBackup({ directory, destination, latestJournal, latestHead })),
  );
}
