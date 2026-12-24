import { think } from './ai.js';

self.onmessage = ({ data }) => self.postMessage({ id: data.id, ...think(data) });
