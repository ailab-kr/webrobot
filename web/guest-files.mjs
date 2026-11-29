// Writing a file into the guest from the page: unkernel's command frame holds at most 64 KB, so a large file goes in
// as several shell commands, each appending a base64 chunk, then one that decodes the whole into place.
export function guestWriteScripts(path, text, chunk = 40_000) {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const b64 = btoa(bin), tmp = `${path}.b64`;
  const q = (s) => `'${s.replace(/'/g, "'\\''")}'`;
  const cmds = [`mkdir -p "$(dirname ${q(path)})" && : > ${q(tmp)}`];
  for (let i = 0; i < b64.length; i += chunk) cmds.push(`printf %s '${b64.slice(i, i + chunk)}' >> ${q(tmp)}`);
  cmds.push(`base64 -d ${q(tmp)} > ${q(path)} && rm -f ${q(tmp)}`);
  return cmds;
}
