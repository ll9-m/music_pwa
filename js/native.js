// Capacitor 原生能力桥接。浏览器环境自动走 web 兜底，不影响现有 PWA。
import { Capacitor, registerPlugin } from '@capacitor/core';

const unavailable = () => Promise.reject(new Error('SAF 仅在 Android 原生环境可用'));

const SafPicker = registerPlugin('SafPicker', {
  web: {
    pickDirectory: unavailable,
    listFiles: unavailable,
    readFile: unavailable,
  },
});

export const isNative = () => Capacitor.isNativePlatform();
export const pickNativeDirectory = () => SafPicker.pickDirectory();
export const listNativeFiles = async (uri) => (await SafPicker.listFiles({ uri })).files || [];
export const readNativeFile = (uri) => SafPicker.readFile({ uri });

export function base64ToFile(base64, name, mime = 'application/octet-stream', lastModified = Date.now(), path = '') {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const file = new File([bytes], name, { type: mime, lastModified });
  if (path) Object.defineProperty(file, 'webkitRelativePath', { value: path });
  return file;
}
