# デザイン用スキル（2026-12-11 社長指示で導入）

LP・画面のデザインで「AIが作ったような見た目」を避けるため、次のスキルを入れている。frontend-design 以外は MIT ライセンスで、
中身（外部への通信など）を確認した版をそのまま置いている。更新するときは中身を確認してから差し替える。

| フォルダ | 元のリポジトリ | 確認した版 |
|---|---|---|
| hallmark | https://github.com/Nutlope/hallmark | 04977e15f3dfd6ee4b74c887dac3eb52665d6c92 |
| taste-skill | https://github.com/Leonxlnx/taste-skill | 952435f63acece7d2fcb4b4d3c1786c1c43603e0 |
| ui-ux-pro-max | https://github.com/nextlevelbuilder/ui-ux-pro-max-skill | 95b29e8302d486bb41278b3e0d3602637d7e059a |
| frontend-design | 社長がチャットに貼った本文と LICENSE.txt（Apache 2.0）をそのまま保存（2026-12-11） | — |
| better-*・build-design・interface-review・viewport-audit | https://github.com/jakubkrehel/skills（ライセンスは better-ui/LICENSE.jakubkrehel） | db4bc36c5ad3689c880b638a9d97aefee2ce25d4 |

使い方の注意（CLAUDE.md の方針が優先）
- 実績の数字・お客様の声などを作らない（hallmark の Floor と同じ）。
- hallmark の画像生成（imagegen.mjs、Together AI の API キーが必要）と、taste-skill の写真取得は使わない。
- LP は軽さが前提。3D やシェーダーの演出は入れない。
- 見た目の自動チェック：`node .claude/skills/hallmark/scripts/sloplint.mjs <ファイル>`（依存なし）。
