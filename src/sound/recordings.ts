/** Two stereo takes per material, ordered as in Activity.mix. Only fetch
 * after opting in to sound. Decode each independently so a missing asset
 * never interrupts the other recordings or the live synth. */
const recordings = ['rain', 'seeds', 'chimes', 'hollow', 'gurgle', 'brook', 'rolling', 'cascade'];

export async function loadRecordings(context: AudioContext, port: MessagePort): Promise<void> {
  await Promise.all(recordings.map(async (name, slot) => {
    try {
      const url = new URL(`./recordings/${name}.b64`, import.meta.url);
      const response = await fetch(url);
      if (!response.ok) throw Error(String(response.status));
      const mp3 = Uint8Array.from(atob(await response.text()), c => c.charCodeAt(0));
      const clip = await context.decodeAudioData(mp3.buffer);
      if (clip.length < 3) throw Error('empty recording');
      const left = clip.getChannelData(0).slice();
      const right = clip.getChannelData(clip.numberOfChannels > 1 ? 1 : 0).slice();
      port.postMessage({ slot, left, right }, [left.buffer, right.buffer]);
    } catch (error) {
      console.warn(`Skipped ${name} recording`, error);
    }
  }));
}
