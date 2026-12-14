/** Which members a text mentions: "@" followed by a member's name or id, ending at a word boundary. */
export function mentioned(text: string, members: readonly { principalId: string; name: string }[]): string[] {
  const names = members.flatMap((m) => [...new Set([m.name, m.principalId])].map((n) => ({ id: m.principalId, name: n.toLowerCase() })));
  // Longest first, so "@Ann Marie" is not read as "@Ann".
  names.sort((a, b) => b.name.length - a.name.length);
  const lower = text.toLowerCase();
  const found = new Set<string>();
  for (let at = lower.indexOf("@"); at !== -1; at = lower.indexOf("@", at + 1)) {
    // Not the "@" inside an e-mail address.
    if (at > 0 && /[\p{L}\p{N}_.]/u.test(lower[at - 1]!)) continue;
    const match = names.find((n) => lower.startsWith(n.name, at + 1) && !/[\p{L}\p{N}_]/u.test(lower[at + 1 + n.name.length] ?? ""));
    if (match) found.add(match.id);
  }
  return [...found];
}
