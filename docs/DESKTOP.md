# Folio PDF デスクトップ版

[PC用の配布ファイル](https://github.com/suzukiYU000/Folio-PDF/releases) · [操作ガイド](../README.md) · [従来のHTML版](https://github.com/suzukiYU000/Folio-PDF/raw/refs/heads/main/release/Folio-PDF.zip)

通常の編集にはログイン、Node.js、Python、サーバーの起動は不要です。PDFとフォントはPCで処理します。HTML版と同じ24書体、レイアウト、履歴、コメント、黒塗り、IDML書き出しを使えます。

## インストール

GitHubの配布ページで **Folio PDF Desktop** の版を選び、下の表にあるファイルをダウンロードします。公開前のビルドや失敗したビルドのファイルは配布ページには表示されません。

| PC | ファイル名 | 使い始めるには |
|---|---|---|
| Ubuntu 24.04・x86-64 | `Folio-PDF-linux-amd64.deb` | ソフトウェアのインストール画面から導入し、「Folio PDF」を開きます。WebKitGTK 4.1を使用します。 |
| Windows・x64 | `Folio-PDF-windows-x64.exe` | インストーラーから導入します。WebView2を使用します。 |
| Mac・Appleシリコン | `Folio-PDF-mac-arm64.dmg` | ディスクイメージ内のアプリを「アプリケーション」にコピーします。 |
| Mac・Intel | `Folio-PDF-mac-intel.dmg` | Intel搭載機用のディスクイメージを使用します。 |

Windowsの発行元署名、macOSのDeveloper ID署名・公証はありません。OSや組織の設定で実行が許可されない場合はセキュリティ設定を変更せず、HTML版をご利用ください。インストーラーのSHA-256は同じ配布ページの `SHA256SUMS` にあります。

**確認範囲**　Ubuntu 24.04のWebKitGTKでサンプルの表示、複数ファイルの起動、保存とキャンセル、終了後の復元、取り消し、模擬Codexによる編集を検証しています。WindowsとMacは実機の操作確認が済んでいません。大切な文書はコピーで動作をご確認ください。

## 開く・保存する

- アプリを開き「開く」を押すか、PDF・`.folio` をドロップします。OSの「アプリケーションで開く」でFolio PDFを選んだ場合も、起動中のウィンドウにタブが増えます。
- **Ctrl＋S**（Macは⌘＋S）で現在の文書をPDFとして保存します。PDFを開いた後の初回上書きは確認画面を表示します。その後は同じ保存先を使い、他のアプリによる変更を検出した場合は保存を中止します。
- **Ctrl＋Shift＋S**（Macは⌘＋Shift＋S）で別名保存します。新規文書・復元したタブ・黒塗り・ページ抽出は保存先を選びます。元のPDFは別名で残せます。
- 枠や再編集可能な要素を残したい場合は「PDFを保存」の右の矢印から「編集用に保存」を選び、`.folio` を保存します。Adobe向けの注釈や履歴を含める場合は「Acrobat用に保存」を選びます。
- **Ctrl＋W**（Macは⌘＋W）で現在のタブだけを閉じます。次回も作業を続けるには「復元用に保存済み」を確認し、タブを残してウィンドウを閉じます。

## 前回の続きとデータの扱い

タブの順番、位置、コメント、版、元に戻す履歴を、アプリ専用のSQLiteデータベースに保存します。復元は原本が移動されていても可能です。原本への上書き許可は再起動後に持ち越しません。手動の「このタブをアプリに保存」はアプリ内の別の保存領域を使います。

**HTML版とデスクトップ版のタブは別々です。** 移行したい文書は元の画面で「編集用に保存」を選び、もう一方で `.folio` を開きます。以前の版を残したい場合は「版管理・比較」で各版を個別に書き出してください。追加したフォントが必要な場合は再度指定します。

復元データは暗号化されていません。元のPDF、黒塗り・削除前の文章、使用した追加書体が含まれます。「タブ一覧」で「次回起動時にタブを復元」をオフにすると自動復元分を削除します。手動のコピーは別途削除します。開くファイルと保存ファイルは各400 MB以下です。大きな文書はPCの空きメモリと空き容量に依存します。

## 「AIに依頼」を使う

PCにCodex CLIを用意し、本人がログインしてください。アプリで「AIに依頼」からページを選び、指示を入力します。「Codexに依頼」を押すと、指示と対象ページの文章・配置情報をオンラインで処理します。PDF本体や画像データは渡しません。黒塗りを含む文書の依頼は無効です。変更案を確認して「変更を反映」を押すまで文書には反映しません。

デスクトップ版はCodex CLIを直接起動します。HTML版の連携プログラムや接続番号は使いません。CLIが見つからない場合は、PCでコマンドが使える状態にしてからアプリを開き直します。Windowsは `codex.exe` が必要です。

## 開発者向け

[各OSのTauri開発環境](https://v2.tauri.app/start/prerequisites/)とRust安定版、Node.js 22以上、npmが必要です。UbuntuではWebKitGTK 4.1およびGTK 3の開発用ライブラリを使用します。開発用クローンのルートで実行します。

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run build:desktop
cargo test --manifest-path src-tauri/Cargo.toml --locked --release --features custom-protocol
npm run desktop:build
```

- `npm run desktop` は開発用のウィンドウを開きます。共通の画面を変更した場合は再ビルドします。
- インストーラーは `src-tauri/target/release/bundle/` に作成します。OS別に `npm run desktop:build -- --bundles deb`、`--bundles nsis`、`--bundles dmg` を指定できます。
- Linuxでは、リリースビルド後に `python3 -B tests/desktop_linux.py` を実行できます。WebKitWebDriver、Xvfb、xauth、xdotool、dbus-run-session、Python 3.10以上、Node.js 24を使用します。一時プロファイル、サンプルのコピー、模擬CLIだけを使います。
- 共通の編集処理は `src/`、ネイティブ機能は `src-tauri/src/` にあります。デスクトップ版のビルドだけが `src/native.desktop.ts` を読み込みます。HTML版の出力は `dist/`、デスクトップ用の埋め込みデータは `desktop-dist/` に分かれます。
- GitHub Actionsの手動実行ではビルド結果だけを保存します。`desktop-v` で始まるリリースタグのプッシュ時は全ビルドの成功後に配布ファイルとSHA-256一覧を公開します。HTML版の `release/Folio-PDF.zip` は変更しません。
