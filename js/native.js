// Capacitor 原生能力桥接。浏览器环境自动走 web 兜底，不影响现有 PWA。
import { Capacitor, registerPlugin } from '@capacitor/core';

const SafPicker = registerPlugin('SafPicker', {
  web: {
    pickDirectory: () => Promise.reject(new Error('SAF 仅在 Android 原生环境可用')),
  },
});

export const isNative = () => Capacitor.isNativePlatform();
export const pickNativeDirectory = () => SafPicker.pickDirectory();
