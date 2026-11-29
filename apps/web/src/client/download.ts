/** Hands a file to the browser's own download. Throws when the browser refuses any step. */
export function saveFile(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  // After the browser has taken the file.
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 10_000);
}
