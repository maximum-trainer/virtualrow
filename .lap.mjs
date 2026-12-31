import { Decoder, Stream } from '@garmin/fitsdk';
import fs from 'node:fs';
const d = new Decoder(Stream.fromByteArray([...fs.readFileSync(process.argv[2])]));
const { messages } = d.read();
const laps = messages.lapMesgs;
for (const l of [...laps.slice(0,8), ...laps.slice(-4)]) console.log(JSON.stringify({st:l.startTime, el:l.totalElapsedTime, ti:l.totalTimerTime, di:l.totalDistance, trig:l.lapTrigger, int:l.intensity}));
const c={}; for(const l of laps){const k=Math.round(l.totalDistance??-1); c[k]=(c[k]??0)+1}; console.log(Object.entries(c).sort((a,b)=>b[1]-a[1]).slice(0,10));
const s=messages.sessionMesgs[0]; console.log('workout?', (messages.workoutMesgs??[]).length, 'sport', s.sport, s.subSport, 'numLaps', s.numLaps);
