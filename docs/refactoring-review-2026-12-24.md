# リファクタリング・追加機能調査（2026-12-24）

対象は Element Modeler 1.8.0（`main` `9a14a28` 時点）。コードベース全体（`js/model-ops.js`, `js/grid.js`, `js/tools.js`, `js/ui/properties/member.js`, `js/canvas2d.js`）を確認し、リファクタリングの要否を判断したうえで、2つのPRループに分けて実施する。

## リファクタリング判断

**実施する（限定・高効果）**

1. `js/model-ops.js` の `splitIntersectingMembers`:
   - 兄弟関数の `mergeNearbyNodes` は PR #75 で純粋モジュール `js/domain/node-merge.js` へ抽出済みだが、交差分割は状態更新と交差判定が混在し、全階をまたいだ O(N²) の全組合せ走査のままだった。
   - 階ごとのグループ化 + X区間スイープ & Y-AABB 枝刈りを行う純粋モジュール `js/domain/member-split.js` へ分離する。
2. `js/ui/properties/member.js`:
   - 過去のコマンド境界ラッパー化によるインデント崩れを整理し、追加する一括編集ロジックは `js/model-ops.js`（`AppState` 経由の薄い委譲）へ配置する。
3. `js/grid.js`（Loop 2で実施）:
   - スナップ座標計算とグリッド描画を分離し、純粋モジュール `js/domain/snap.js` へ抽出する。

## Web・GitHub調査と採用判断

| 一次資料 | 確認内容 | このリポジトリへの適用 |
| --- | --- | --- |
| [mourner/flatbush](https://github.com/mourner/flatbush) / [anvaka/isect](https://github.com/anvaka/isect) | AABB空間索引で線分交差の候補対を絞り込んでから厳密判定する構成 | 外部依存を追加せず、階別グループ化 + X区間スイープ + Y-AABB判定を `js/domain/member-split.js` に実装 |
| [CSI SAP2000/ETABS Frame Releases](https://docs.csiamerica.com/help-files/etabs/Menus/Assign/Frame/Releases_and_Partial_Fixity.htm) | 選択したフレーム部材へ I/J端の解放条件を一括適用し、局所軸の向き反転で接続方向を整えるワークフロー | 複数選択プロパティに「一括材端条件変更（Keep/ピン/剛/バネ、種別範囲、両端ピン/両端剛プリセット）」と「向き反転（I ↔ J）」を追加 |
| [QCAD: Reverse](https://www.qcad.org/doc/qcad/latest/reference/en/scripts/Modify/Reverse/doc/Reverse_en.html) | 線分等の始点・終点を反転する基本編集コマンド | 梁・水平ブレースに限り始点/終点・材端条件・`explicit3d` の `startZ`/`endZ` を反転。柱・鉛直ブレースは鉛直/対角の意味保持のため対象外 |
| [QCAD / LibreCAD Object Snap](https://librecad.org/) | 中点スナップ（SnapMiddle）とスナップ種別インジケータ表示 | Loop 2で「中点スナップ（トグル可）」と 2D スナップ記号表示を追加予定 |

## Loop 1: 交差分割の純粋化 + 一括材端条件・向き反転

### 互換性・設計方針

- `planIntersectingMemberSplits(entries, tolerance)`:
  - 階（`levelId`）ごとに分割対象をグループ化し、X方向 `minX` 昇順スイープと Y-AABB 重なり判定で候補対を抽出。
  - 近接重複点の除外順序まで旧実装と完全に一致させるため、抽出ペアを元の `(i, j)` 順に並べ替えてから交点・T字投影を評価し、各部材上で `t` 昇順に返す。
  - 非有限座標および1 mm未満・重複IDはスキップし、極端に大きな有限座標（`|v| > 1e15`）を含む場合は安全のため階別全組合せ走査へフォールバック。
- `updateMembersEndConditions(state, ids, { endI, endJ, memberType })`:
  - 現在の `condition` / `springSymbol` と既に一致する部材は更新せず、変更件数 0 の場合は `revision` と Redo スタックを保持する。
- `reverseMembers(state, ids)`:
  - 梁（`beam`）・水平ブレース（`hbrace`）のみ対象。柱（`column`）・鉛直ブレース（`vbrace`）および非 `explicit3d` の同節点部材はスキップする。
  - `startNodeId ↔ endNodeId`, `endI ↔ endJ`, `explicit3d` 時の `startZ ↔ endZ` を入れ替える。

### ローカル速度測定（`splitIntersectingMembers`）

Apple Silicon macOS / Node.js 環境で各条件 5 回測定した中央値（`makeGrid(50)` でウォームアップ後）。

| 条件 | 変更前 (ms) | 変更後 (ms) | 備考 |
| --- | ---: | ---: | --- |
| 平行梁 1,000 本（同一階） | 21.294 | 3.924 | 約 5.4 倍 |
| 平行梁 2,000 本（同一階） | 78.228 | 6.493 | 約 12.0 倍 |
| 平行梁 500 本 × 4 階 | 52.294 | 1.056 | 約 49.5 倍 |
| 40×40 交差格子（80本→3,280本生成） | 141.854 | 163.031 | 全ペア交差・`addMember`/`removeMember` 支配条件（同程度） |

## 検証（Loop 1）

- `npm run check`: JavaScript テスト・Python core・バージョン整合・ESLint / HTMLHint / Stylelint をローカル実行。
- `npx playwright test tests/e2e/member-batch-ops.spec.js`: Chromium / Firefox / WebKit で一括材端条件・向き反転・Undo/Redo を検証。
- GitHub Actions は利用制限のため実行しない。

## 追補（Loop 2）: 純粋スナップドメイン + 中点スナップ + 2Dスナップ記号

- `js/grid.js` からスナップ座標計算（`snapToGrid`, `findNearestMidpoint`, `resolveSnapPoint`）を純粋モジュール `js/domain/snap.js` へ抽出。
- スナップ優先順位は `端点（Node） > 中点（Midpoint） > 通り芯（Axis） > グリッド（Grid）`。
  - 柱・非表示部材・長さ1 mm未満の線材は中点スナップの対象外。
  - 節点/部材ドラッグ中は移動中の自身（節点に接続する部材、および部材本体と両端節点に接続する隣接部材）を中点候補から除外する。
- `settings.snapMidpoint` を追加（既定値 `true`、旧CADデータ読込時は `true`、明示的な `false` は保存・復元）。
- `applySnap()` の戻り値形式（`{ x, y }` または `{ x, y, nodeId }`）は後方互換を維持し、スナップ種別（`kind`）と対象ID（`memberId`）は `resolveSnap()` で返す。
- 2Dキャンバス上にテーマ対応のスナップ記号（端点=四角、中点=三角、通り芯=ひし形、グリッド=十字）とラベル（配置ラベル設定に連動、プレビューラベル表示時は重なり防止のため下側へオフセット）を表示し、`mouseleave` / パン開始 / Space / Esc / ドラッグ終了 / 3D切替 / スナップOFF（中点OFF時は中点指標）で消去する。

### 検証（Loop 2）

- `npm run check`: `test/snap.test.js` を含む全ローカル検証を実行。
- `npx playwright test tests/e2e/snap-midpoint.spec.js tests/e2e/member-batch-ops.spec.js`: Chromium / Firefox / WebKit で中点スナップ・トグル・指標消去と回帰がないことを確認。
