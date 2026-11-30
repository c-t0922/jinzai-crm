/** "ユーザー名:パスワード,ユーザー名:パスワード"（端末1, 端末2 …の順） */
export function parseAccounts(v: string | undefined) {
  return (v ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const i = s.indexOf(":");
      return i > 0 ? { user: s.slice(0, i), pass: s.slice(i + 1) } : null;
    })
    .filter((a): a is { user: string; pass: string } => !!a && !!a.pass)
    .slice(0, 10);
}
