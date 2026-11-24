/** Saves bytes as a file download in the browser. */
export function saveFile(data: BlobPart, filename: string, type = 'application/vnd.ant.fit'): void {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
