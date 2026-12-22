// Rehearses arrivals away from the page, so the animation never waits on one.
import { rehearse } from './path27.js';

self.onmessage = ({ data }) => self.postMessage(rehearse(data));
