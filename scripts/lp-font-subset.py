"""
専用ページ（スマホ LP）の見出し書体を、使う文字だけに絞って public/lp/ に保存する（P2-DM-16）。
Google Fonts の text= 指定で 1 ファイル約 30KB にする（全文字だと 100 ファイル以上・数百 KB）。
見出しの文言を変えたら、下の TEXT に文字を足して実行し、ファイル名の v 番号を上げて CSS も直す。
  python3 scripts/lp-font-subset.py
入っていない文字は端末の書体で表示される（崩れはしない）。
"""
import re
import subprocess
import urllib.parse

TEXT = (
    "あなたの経歴、年収はまだ上がるかもしれません。無料西島20代で不動産会社の役員に昇格。年収を上げたい方だけ、お申し込みください。上"
    "今の仕事が好きですか？それとも、慣れているだけですか？あなた専用面白い仕事は、年収アップの先にある。あなたの可能性を、一緒に見つけます。今のままでいいのか。一度だけ、確認してください。"
    "配信の停止ありがとうございます配信を停止しました承知しました面談の日時を選ぶご予約を承りました月日（）〜0123456789:,.・日月火水木金土約名万円"
)
# LP③ の手書き文字（Klee One）と英字の斜体（Instrument Serif）。lp-advisor.tsx の手書き部分を変えたらここも直す
HAND = "面談担当の西島ですまずは気軽にかんたん3ステップお待ちしています！はじめまして、。あなたの頑張りが、ちゃんと報われる道を一緒に考えます転職ありきの話はしません―"
EN = "Your career advisorUndervaluedRediscoverExplorer0123456789"
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36"
VERSION = "v1"
chars = "".join(sorted(set(TEXT)))
for name, family, text in [("lp-serif", "Noto+Serif+JP:wght@900", chars), ("lp-sans", "Noto+Sans+JP:wght@900", chars), ("lp-num", "Anton", "0123456789,?"), ("lp-hand", "Klee+One:wght@600", "".join(sorted(set(HAND)))), ("lp-serif-en", "Instrument+Serif:ital@1", EN)]:
    url = f"https://fonts.googleapis.com/css2?family={family}&text={urllib.parse.quote(text)}"
    css = subprocess.run(["curl", "-s", "-A", UA, url], capture_output=True, text=True, check=True).stdout
    src = re.findall(r"url\((https://[^)]+)\)", css)[0]
    subprocess.run(["curl", "-s", "-A", UA, "-o", f"public/lp/{name}.{VERSION}.woff2", src], check=True)
    print(name, "ok")
