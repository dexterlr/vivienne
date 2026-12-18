export const rate = 48000;
export const maxSeconds = 120;
export const roles = {
  dialogue: "Dialogue", music: "Music", ambience: "Ambience", effects: "Effects",
};
export type Role = keyof typeof roles;
export type Channel = {
  role: Role;
  channels: Float32Array[];
  offset: number; // Signed samples on the picture timeline.
  level: number;
  muted: boolean;
};
export type Stereo = {left: Float32Array; right: Float32Array; gain: number};

export function clipPath(id: string) {
  return /^[0-9a-f]{64}$/.test(id) ? "/api/codexforge/social-clips/" + id + "/video" : null;
}

function frames(duration: number) {
  const count = Math.round(duration * rate);
  if (!Number.isFinite(duration) || count < 1 || duration > maxSeconds) throw Error("Unsupported timeline.");
  return count;
}

function check(track: Channel) {
  const {channels, offset, level, role} = track;
  if (!Object.hasOwn(roles, role) || !Number.isInteger(offset) || Math.abs(offset) > maxSeconds * rate ||
      !Number.isFinite(level) || level < 0 || level > 200 || ![1,2].includes(channels.length) ||
      channels.some(c => !c.length || c.length > rate * maxSeconds || c.length !== channels[0].length)) {
    throw Error("Invalid track.");
  }
}

export function inspectVoice(track: Channel, duration: number) {
  check(track);
  const length = frames(duration);
  const peaks = new Float32Array(240);
  const cues: number[] = [];
  const block = rate / 100;
  let quiet = 15;
  const [l,r=l] = track.channels;
  for (let i = 0; i < length; i += block) {
    let sum = 0;
    for (let j = i; j < Math.min(i + block,length); j++) {
      const sample = j - track.offset;
      if (sample < 0 || sample >= l.length) continue;
      const value = Math.max(Math.abs(l[sample]),Math.abs(r[sample]));
      const bin = Math.floor(j * peaks.length / length);
      peaks[bin] = Math.max(peaks[bin],value);
      sum += value * value;
    }
    // A fresh 10 ms speech-energy window following at least 150 ms of quiet.
    if (sum / block >= 0.025 ** 2) {
      if (quiet >= 15) cues.push(i / rate);
      quiet = 0;
    } else quiet++;
  }
  return {peaks,cues};
}

// Mix once in timeline coordinates. The player and WAV writer consume the same
// samples, including headroom protection and ducking across seek boundaries.
export function mix(tracks: Channel[], duration: number, duck: number): Stereo {
  const count = frames(duration);
  if (!Number.isFinite(duck) || duck < 0 || duck > 100) throw Error("Invalid ducking depth.");
  const left = new Float32Array(count);
  const right = new Float32Array(count);
  const bed = new Float32Array(count);
  const ordered = tracks.slice().sort((a,b) => Number(b.role === "dialogue") - Number(a.role === "dialogue"));
  let voice = false;
  for (const track of ordered) {
    check(track);
    if (track.muted || !track.level) continue;
    const {channels,offset,role} = track;
    const [l,r=l] = channels;
    const volume = track.level / 100;
    const background = role === "music" || role === "ambience";
    const end = Math.min(count,offset + l.length);
    for (let i = Math.max(0,offset); i < end; i++) {
      const gain = volume * (background && voice ? bed[i] : 1);
      left[i] += gain * l[i-offset];
      right[i] += gain * r[i-offset];
    }
    if (role === "dialogue" && duck) {
      voice = true;
      let amount = 0;
      let hold = 0;
      for (let i = 0; i < count; i++) {
        if (Math.max(Math.abs(left[i]),Math.abs(right[i])) > 0.025) hold = rate * 0.06;
        const talking = hold-- > 0;
        amount += ((talking ? 1 : 0) - amount) / (rate * (talking ? 0.006 : 0.06));
        bed[i] = 1 - amount * duck / 100;
      }
    }
  }
  let peak = 0;
  for (let i = 0; i < count; i++) peak = Math.max(peak,Math.abs(left[i]),Math.abs(right[i]));
  if (!Number.isFinite(peak)) throw Error("Invalid signal.");
  const gain = peak > 1 ? 0.98 / peak : 1;
  if (gain < 1) for (let i = 0; i < count; i++) {
    left[i] *= gain;
    right[i] *= gain;
  }
  return {left,right,gain};
}

export function chime() {
  return Float32Array.from({length: rate * 0.45}, (_, i) => {
    const t = i / rate;
    return Math.min(1,t * 250) * Math.exp(-16*t) *
      (0.45*Math.sin(2*Math.PI*880*t) + 0.18*Math.sin(2*Math.PI*1320*t));
  });
}

export function wav({left,right}: Stereo) {
  const data = new ArrayBuffer(44 + left.length * 4);
  const view = new DataView(data);
  const text = (at:number, value:string) => {
    for (let i=0; i<value.length; i++) view.setUint8(at+i,value.charCodeAt(i));
  };
  text(0,"RIFF");
  view.setUint32(4,data.byteLength-8,true);
  text(8,"WAVEfmt ");
  view.setUint32(16,16,true);
  view.setUint16(20,1,true);
  view.setUint16(22,2,true);
  view.setUint32(24,rate,true);
  view.setUint32(28,rate*4,true);
  view.setUint16(32,4,true);
  view.setUint16(34,16,true);
  text(36,"data");
  view.setUint32(40,data.byteLength-44,true);
  const pcm = (v:number) => Math.round(v * (v < 0 ? 32768 : 32767));
  for (let i=0; i<left.length; i++) {
    view.setInt16(44+i*4,pcm(left[i]),true);
    view.setInt16(46+i*4,pcm(right[i]),true);
  }
  return data;
}
