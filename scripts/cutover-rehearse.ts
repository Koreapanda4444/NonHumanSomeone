import { Cutover, type SenderProcess } from '../apps/server/src/cutover.js';
let oldRunning = true,
  newRunning = false,
  overlap = 0;
const observe = () => {
  if (oldRunning && newRunning) overlap++;
};
const old: SenderProcess = {
  running: async () => oldRunning,
  start: async () => {
    oldRunning = true;
    observe();
  },
  stop: async () => {
    oldRunning = false;
  },
};
const next: SenderProcess = {
  running: async () => newRunning,
  start: async () => {
    newRunning = true;
    observe();
  },
  stop: async () => {
    newRunning = false;
  },
};
const rehearsal = new Cutover(old, next);
await rehearsal.forward();
if (oldRunning || !newRunning) throw Error('Forward rehearsal failed');
await rehearsal.rollback();
if (!oldRunning || newRunning || overlap) throw Error('Rollback rehearsal failed');
console.log(
  JSON.stringify({
    mode: 'mock',
    forward: true,
    rollback: true,
    simultaneousSenders: overlap,
    realProcessesTouched: false,
  }),
);
