# AIにFolio PDFのHTML版のセットアップを頼む

PC用アプリの導入には [デスクトップ版のプロンプト](DESKTOP.md#aiにセットアップを頼む) を使います。

次の枠をまとめて、作業するPC上のエージェントに渡してください。標準の依頼はインストールと照合で完了します。編集するPDFを渡す必要はありません。

## そのまま使えるプロンプト

```text
このPCに Folio PDF を通常ユーザー権限でセットアップしてください。
公式の https://github.com/suzukiYU000/Folio-PDF.git の main を使います。

1. OS、Git、Python 3.10以上を確認し、既存の作業と重ならない新しいフォルダに
   クローンしてください。管理者権限やシステム設定の変更は使わないでください。
2. ルートの AGENTS.md と docs/AI_SETUP.md を読み、取得元・ブランチ・HEADを
   確認してください。開始時点で差分や未追跡ファイルがあれば止めてください。
3. Pythonの -B を付け、setup_folio.py に --verify-only、--install、--check、
   --verify-only を1つずつ指定し、この順番で実行してください。
   失敗したら停止し、原因を報告してください。自動修正はしないでください。
4. 公式スクリプトによる新規 dist/ の作成のみ許可します。ソース、検証値、ZIP、
   起動処理、依存関係、ロック、テスト、フォント、指示書の編集は禁止です。
   npm、再ビルド、コミット、プッシュ、公開、自動起動やポート開放も不要です。
5. 私のPDF、ブラウザデータ、認証情報、クリップボードには触れないでください。
   サーバーの起動、Codexへの送信、ログインも行わないでください。
6. 最後にHEADが同じでGitの変更がないことを確認し、保存場所、照合結果、
   未確認事項、Folio.html の開き方を日本語で簡潔に報告してください。
```

通常のセットアップではブラウザや Codex を立ち上げません。必要なら次のいずれかを依頼に追加できます。

- **コマンドの動作確認**　「Node.js 22以上があれば、同梱サンプルだけで下記のオフライン確認も行ってください。」
- **Codex連携版の起動**　「照合後、このPCだけで連携版を起動し、起動結果と終了方法を教えてください。ブラウザの操作とログインは私が行います。」この指定がある場合は、上のプロンプトの起動禁止を連携プログラムの起動だけ解除します。

PDF自体をAIに編集してもらう方法は [AI_GUIDE.md](../AI_GUIDE.md) にあります。

## 利用環境

| 目的 | 必要なもの |
|---|---|
| 自分で通常版を使う | [完成版ZIP](https://github.com/suzukiYU000/Folio-PDF/raw/refs/heads/main/release/Folio-PDF.zip) とPCのChrome。空のフォルダに展開し `Folio.html` を開きます。 |
| AIに導入・照合を頼む | Git、Python 3.10以上。クローン後はPython標準ライブラリのみを使います。 |
| ファイル編集コマンドを使う | 上記に加え Node.js 22以上 |
| アプリの「AIに依頼」から送信する | Node.js 22以上、ログイン済みのCodex CLI、インターネット接続 |

Git や Python がない場合はその旨を報告し、手動で完成版ZIPを使う方法を案内します。Node.js や Codex CLI がなくても通常版は使えます。

## 導入担当者の実行手順

### 1. 新規クローンを確認する

通常ユーザーが書き込める親フォルダを選びます。次の `Folio-PDF` はまだ存在しないフォルダ名です。同名のフォルダがあれば別の新しい名前を使用してください。各行の終了コードを確認し、失敗時は先へ進みません。

```sh
git clone --depth 1 --single-branch --branch main https://github.com/suzukiYU000/Folio-PDF.git Folio-PDF
cd Folio-PDF
git branch --show-current
git rev-parse HEAD
git status --porcelain=v1 --untracked-files=all
```

[AGENTS.md](../AGENTS.md) とこの文書を確認します。取得元は公式リポジトリ、ブランチは `main`、最後の出力は空であることを確認します。リモートURLに含まれ得る認証情報は表示しません。特定の版を指定された場合は、その参照先や利用者が別途提示したコミットIDも照合します。

既存のクローンは利用者が明示した場合だけ使います。取得元や作業状態を確認し、既に `dist/` があれば `--install` を省き、照合だけを行います。欠けたファイルの補充、削除、上書きはしません。

### 2. 配布物を照合して展開する

| 順序 | Windows | macOS・Linux |
|---|---|---|
| 配布ZIPの照合 | `py -3 -B setup_folio.py --verify-only` | `python3 -B setup_folio.py --verify-only` |
| 新規展開 | `py -3 -B setup_folio.py --install` | `python3 -B setup_folio.py --install` |
| 展開内容の照合 | `py -3 -B setup_folio.py --check` | `python3 -B setup_folio.py --check` |
| 配布ZIPの再照合 | `py -3 -B setup_folio.py --verify-only` | `python3 -B setup_folio.py --verify-only` |

Windows で `py` がない場合はバージョンを確認した上で `python` に置き換えられます。いずれかの終了コードが0以外なら停止します。途中で作られたフォルダを自動削除しません。

`--verify-only` は `release/SHA256SUMS`、ZIPの構成と破損の有無を確認します。`--install` は新規の `dist/` に既定の11ファイルだけを展開します。`--check` は展開先のファイル一覧と各ファイルの内容を照合します。照合値とZIPが両方置き換えられた場合にはハッシュの一致だけでは判別できません。取得元とコミットも確認してください。

### 3. 作業後の確認

```sh
git rev-parse HEAD
git status --porcelain=v1 --untracked-files=all
```

HEAD が開始時と同じで、status が空なら終了です。`dist/` は Git の管理対象外なので、ファイルの一致は別途 `--check` で確認します。導入中の[変更禁止箇所](../AGENTS.md)を守り、差分があれば修正しません。検証結果と未実施の確認を分けて報告します。

## 依頼があった場合だけ行うオフライン確認

```sh
node --version
node dist/folio.mjs doctor
node dist/folio.mjs apply dist/sample.pdf --plan dist/sample.json --dry-run
```

`doctor` の `ok` と `--dry-run` の `ok`、`dryRun` がすべて `true` であることを確認します。個人のファイルで試したり、データを外部に送ったりしません。

## 利用者の初回起動

- **PDFの編集**　`dist/Folio.html` を Chrome で開きます。図解ガイドは `dist/Folio-Guide.html` です。
- **Codex連携**　本人が Codex CLI にログインした状態で `node dist/Folio-Codex.mjs` を実行します。エージェントが起動する場合は `--no-open` を付けます。端末に起動完了が表示されたら、本人が [このPCの連携版](http://127.0.0.1:47631/) を開きます。終了は端末で Ctrl+C です。接続番号は本人が照合します。
- **「アクセスできません」と表示されたら**　連携版のリンクは起動中だけ使えます。PC再起動後は同じ起動コマンドを実行してください。他のプロセスを止めたり、ファイアウォールを変更したりする必要はありません。
- **文書の復元**　直接開いたHTMLと連携版のタブは別々に保存されます。以前と同じブラウザ、開き方、ファイルの場所を使います。大切な文書は `.folio` にも保存してください。
