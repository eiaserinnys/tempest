export function personName(by: string) {
  if (by.startsWith('invite:')) return '작업자';
  if (by.startsWith('agent:')) return by.slice(6);
  return by.includes('@') ? by.split('@')[0] : by;
}
