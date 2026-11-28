// 通用小工具：路径与扩展名
// 这些函数原来在 scanner.js / views.js / np.js 里各写了一份，
// 收敛到这里，避免同一个判断在不同模块里出现不同行为

/** 文件扩展名（不含点，统一转小写） */
export const extOf = (name) => {
  const i = (name || '').lastIndexOf('.');
  return i >= 0 ? name.slice(i + 1).toLowerCase() : '';
};

/** 相对路径的目录部分（没有目录时为空串） */
export const dirOf = (rel) => (rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '');

/** 相对路径的文件名部分 */
export const nameOf = (rel) => (rel.includes('/') ? rel.slice(rel.lastIndexOf('/') + 1) : rel);
