// A local look at a pasted challenge link, for usability only: the server checks it again against
// its own target catalog, and that check is the one that counts.
export const MAX_LINK_CHARS = 512;
const CHALLENGE_PATH = /^\/challenge\/[A-Za-z0-9_-]{1,256}$/;

export type LinkCheck = { readonly ok: true; readonly url: string } | { readonly ok: false; readonly message: string };

export function checkChallengeLink(text: string, targetOrigin: string): LinkCheck {
  const value = text.trim();
  const refuse = (message: string): LinkCheck => ({ ok: false, message });
  if (value === '') return refuse('Paste a challenge link.');
  if (value.length > MAX_LINK_CHARS) return refuse(`A challenge link has at most ${MAX_LINK_CHARS} characters.`);
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return refuse('This is not a complete web address.');
  }
  if (url.origin !== targetOrigin) {
    return refuse(`Only challenge links of ${targetOrigin} are supported. Other websites are not.`);
  }
  if (url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '') {
    return refuse('A challenge link has no user name, query or fragment.');
  }
  if (!CHALLENGE_PATH.test(url.pathname) || value !== `${targetOrigin}${url.pathname}`) {
    return refuse('A challenge link has the form …/challenge/ followed by its code.');
  }
  return { ok: true, url: value };
}
