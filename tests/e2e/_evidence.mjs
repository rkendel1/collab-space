/**
 * Evidence is committed to the repository, so it never carries a credential. A runtime that echoes one (FeltKit
 * 0.6.3 returns the caller's bearer token as AppPort `authorizationDecision.sessionId`) is redacted here, before
 * anything is written. The prefix stays so a reader sees what kind of value was there.
 */
const CREDENTIAL = /\b(fks|abs|abo|fkk|fkop)_[A-Za-z0-9_-]{16,}/g;
export const redactCredentials = (text) => text.replace(CREDENTIAL, "$1_[redacted: a credential; never recorded]");
export const evidenceJson = (value) => redactCredentials(JSON.stringify(value, null, 2)) + "\n";
