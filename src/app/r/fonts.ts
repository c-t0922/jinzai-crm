import { Anton, Noto_Sans_JP, Noto_Serif_JP } from "next/font/google";

// 専用ページ（スマホ LP）だけで使う見出し書体。使った文字の分だけ読み込まれる（先読みしない）
// LP① 明朝の極太（雑誌の表紙のような見出し）／LP② ゴシックの極太＋数字用の縦長書体
export const lpSerif = Noto_Serif_JP({ weight: ["900"], subsets: ["latin"], display: "swap", preload: false, variable: "--font-lp-serif" });
export const lpSans = Noto_Sans_JP({ weight: ["900"], subsets: ["latin"], display: "swap", preload: false, variable: "--font-lp-sans" });
export const lpNum = Anton({ weight: "400", subsets: ["latin"], display: "swap", preload: false, variable: "--font-lp-num" });
export const lpFontVars = `${lpSerif.variable} ${lpSans.variable} ${lpNum.variable}`;
