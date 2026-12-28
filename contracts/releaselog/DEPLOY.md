# ReleaseLog: deployment & operations

Starting with RugSnare 1.10.1, [npm signatures and Sigstore provenance](../../docs/release-verification-1.10.1.md) are the default release check. Base is optional. Historical records and deployment notes follow. Use the [current release procedure](../../DEPLOY.md) for new versions.

Base mainnet has been live since 2026-10-04 at `0x78406c32F2054C7DF91aD0A2C258Ad0936838B1e` on chain 8453. Base Sepolia holds historical testnet entries on chain 84532.

## RugSnare 1.7.2 release record

| Record | Value |
|---|---|
| npm archive | https://registry.npmjs.org/rugsnare/-/rugsnare-1.7.2.tgz |
| Archive SHA-256 | `7fdfa33d8652e1fcb95e909e67e0440d3c006643de37b721bf50589102ccb84a` |
| Build source | `f4388c449243084dc3479885edef664ae3c3403b` |
| Provenance | [Sigstore](https://search.sigstore.dev/?logIndex=4204829324) |
| Base Mainnet | Chain 8453, ReleaseLog `0x78406c32F2054C7DF91aD0A2C258Ad0936838B1e` |
| Version key | `0x9793c7a400e1be26573ed5323ea399cd8fb31e47230c6a4ce6535be04972e26f` |
| ReleasePinned | [Transaction](https://basescan.org/tx/0xa86e1749aad4ea5798dbe0906de4d56d54beae073c9a7d74729b2fe813b125cc), block 64926021, 2026-12-02 01:39:39 UTC |
| Event version | `1.7.2` |
| Desktop MCPB SHA-256 | `95c394886f40f882502d9664f069206cce83f2072813606223a10b3c36f192e2` |

## Пин 1.7.1 (2026-12-01 UTC) — ОПУБЛИКОВАНО И ЗАПИНЕНО

| Parameter | Value |
|---|---|
| npm | `rugsnare@1.7.1`, published with GitHub Actions OIDC |
| Artifact SHA-256 | `2950ab1c1c44b1a382b308c4a12641abced9efffbabc8a2ab54b42319ef87bdb` |
| versionKey | `0x31a7fbae8cd9be657055192eac3963c4f9e6c68aa2cc67ca44d28b9479dbfe5e` |
| Base Mainnet contract | `0x78406c32F2054C7DF91aD0A2C258Ad0936838B1e`, chainId 8453 |
| Contract timestamp | 2026-12-01 22:31:27 UTC |
| Attested source commit | `7f8048b76b9dd49bd056364b8bd80cd793fe26d2` |
| Provenance | [Sigstore log 4204358774](https://search.sigstore.dev/?logIndex=4204358774) |
| Verification | [Independent registry signature, SRI, provenance and Base storage check](https://github.com/Paraphern/rugsnare/actions/runs/46760819977) |
| Tests | 535/535 |

No runtime or MCP tool definition changes from 1.7.0. The archive pin was checked by reading getRelease(versionKey) on Base Mainnet. The transaction hash and event string are not yet independently recorded in this document. The npm gitHead field is absent; the verified SLSA attestation binds the package digest to the exact source commit.

## Пин 1.6.1 (2026-11-21) - ОПУБЛИКОВАНО, ПИН ОЖИДАЕТ ТРАНЗАКЦИИ

| Parameter | Value |
|---|---|
| Pin tx | `PENDING` (setRelease на Basescan, юзер) |
| artifact sha256 | `652466da528a604aaa60d819085e1662ab4084bfe5adc317c236008d251da187` (CDN tarball rugsnare-1.6.1.tgz, 162203 bytes; локальный pack shasum `97895e2ba0384e5f9de858bd88201b47095edc46`, integrity `sha512-4JTFEw9wfH5LH[...]Rsahl6c0iOk0Q==`) |
| versionKey | keccak256("1.6.1") = `0x2e885c8209486966b909ff487b49d8e217e9c3e807115a144af9325bb6303635` |
| npm | rugsnare@1.6.1 published 2026-11-21; latest подтвердился в реестре; npx smoke `rugsnare 1.6.1` OK |
| Проверка | `npx rugsnare@1.6.1 verify --chain base` -> после пина ждём VERIFIED |
| git | merge PR #23 = `b6f681bb`, бамп+CHANGELOG = `f3ebe0c9` = тег `v1.6.1`; сьют 531/531 на main и в prepack |

Состав релиза: security hardening из внешнего отчёта (4 находки: batch P1,
prototype P1, Origin P2, runId P2 + бонус переносимости stdin). Ревью: DEV T-039,
REVIEW T-040 APPROVE (живые проверки), COORD-спотчек. .mcpb: rugsnare-1.6.1.mcpb
(бандл синхронизирован с src, F-2-фиксы в бандловом pins.js подтверждены grep 3x hasOwn).

## Пин 1.6.0 (2026-11-07) - ОПУБЛИКОВАНО И ЗАПИНЕНО

| Parameter | Value |
|---|---|
| Pin tx | `0x7aa9ed7742a70279bce9836c48cb2699e5e4478edcc4a8584c704fc0324e5e93` (block 54415625) |
| Event check | topics[1]=versionKey `0x89e9e294...` ✓, data=artifactHash `0xb698fff6...` + "1.6.0" ✓ (Basescan Write Contract; логи через publicnode RPC) |
| artifact sha256 | `b698fff607f015e10309c005452f4c3a864752d496f2bde9b0010e4387269d2e` (коммит 8ca5fd95 = тег v1.6.0; 43 файла, без mimosa/ключей) |
| versionKey | keccak256("1.6.0") = `0x89e9e2942a3a0ae264f9fc69cc446d8ed0f2be17b1e0b46fb3d7388eff1f1ab9` |
| npm | rugsnare@1.6.0 published 2026-11-07; dist.shasum `f6239ad501b45c6afe361465368bf62033c756e1`, integrity `sha512-pwLhwCw42MPjk...Gmg==`; CDN byte-identical (sha256 совпадает) |
| Проверка | `rugsnare verify <CDN-tarball> --version 1.6.0 --chain base` -> **VERIFIED** (pinned at 2026-11-07T17:45:00Z) |

Состав релиза: runtime protection из внешнего ChatGPT-вклада (PR #16/#17/#20,
integration #22): startup pin verification (Ed25519 pins.sig до спавна сервера),
per-tool auto-quarantine в enforce (call-time блокировка, P2-1 race fix),
canary response shapes (структура массивов, MCP isError, __proto__-защита).
Семантические ужесточения: UNCHANGED-неутверждённые под карантином (F-1);
orphan-sig = TAMPERED (F-3). 526/526 тестов, CI зелёная на всех платформах.
Ревью: три прохода REVIEW (T-021, T-031, T-035) + T-037 npm-gate.
Отдельно: CHANGELOG [1.6.0] датирован 2026-11-07; twitter @Muddlethwack;
README npm-latest честно менялся после publish (16177674); DEPLOY.md header
MAINNET LIVE. GitHub Release: v1.6.0 с нотами. MCP Registry auto-publish on
tag (OIDC workflow). Autogen #7353 ответ запощен (now on npm). Cline #15148
ответ запощен (published features only). Smithery закрыт (Arcade.dev).

| Parameter | Value |
|---|---|
| Contract | `0x78406c32F2054C7DF91aD0A2C258Ad0936838B1e` |
| Network | Base Sepolia (chainId 84532) |
| Signer (immutable) | `0x24d0A3d0562CF4A62E5decAEB77356B51514258e` — verified via eth_call |
| Genesis fingerprint | `87289542A1FB9A9AEA60974BEEEAD3348C93D91E` — verified via the `FingerprintPublished` event |
| Genesis tx | `0x51af00900781008967de8edd0c16b3ebd38d4d5b2f944cb32202089f83813955` |
| Explorer | https://sepolia.basescan.org/address/0x78406c32F2054C7DF91aD0A2C258Ad0936838B1e |
| Compiled with | solc 0.8.24 (artifacts: `build_ReleaseLog.bin` / `.abi` next to this file) |

Use `rugsnare verify <file> --version <v> --chain base-sepolia` for historical testnet records. The CLI knows the deployed addresses for both networks.

## Optional mainnet record

1. Follow the [release procedure](../../DEPLOY.md) first. Use the verified npm tarball. Replace `X.Y.Z` with the exact published version, without a leading `v`.

```bash
sha256sum rugsnare-X.Y.Z.tgz
node -e "import('./product/src/keccak.js').then(m=>console.log('0x'+m.keccak256('X.Y.Z')))"
```

2. An authorized signer can submit `pin(versionKey, artifactHash, "X.Y.Z")` on Base mainnet. Verify chain 8453, the contract address, both 32-byte values and the exact version string before signing.
3. Check all three fields in the mined `ReleasePinned` event. The read method `getRelease` returns the hash and timestamp only. Run `node product/src/cli.js verify rugsnare-X.Y.Z.tgz --version X.Y.Z --chain base` and record the confirmed transaction and block.

## What this is

`ReleaseLog.sol` records SHA-256 values under version keys. The release wallet is the sole signer. The contract emits `ReleasePinned` and refuses to replace an existing nonzero entry. There is no upgrade or signer replacement method. Use `--chain base` to compare a local archive with the mainnet record.

## Limitations

The record depends on the signer and the selected RPC endpoint. A transaction cannot establish build provenance. If the signer is compromised, mark the contract as compromised in the README and security policy, and publish details of any replacement contract. See [SECURITY.md](../../SECURITY.md) for historical OpenPGP records and disclosure instructions.

---

# Mainnet Base: первый деплой (решение принято 2026-10-04, релиз 1.0.0)

Решение: **1.0.0 пиннится в Base mainnet** (chainId 8453 / 0x2105). Sepolia-контракт остаётся
живым для истории (0.1.0–0.5.1 уже запинены там и проверяемы).

## Что нужно ДО релиза (владелец)

1. **Заправить релизный кошелёк** `0x24d0A3d0562CF4A62E5decAEB77356B51514258e`
   на **Base mainnet**. Требуется ~0.0005 ETH: вся последовательность
   (деплой + genesis + pin, ~1.5M gas при газе 0.006 gwei) ≈ 0.05–0.50 USD
   при ETH = 2700 USD (замер 2026-10-04).
   **Статус: ГОТОВО — живой eth_getBalance 2026-10-04 15:42 подтверждает
   0.002177 ETH на Base mainnet (chainId 8453). Этого хватает на весь
   релизный набор и запас на десятки пинов.**
2. Ключ/кошелек тот же, которым деплоилась Sepolia (Remix-флоу, ничего нового).

## Порядок деплоя (Remix, тот же флоу, сеть = Base Mainnet)

1. Remix → Deploy → ENVIRONMENT: Injected Provider (кошелёк 0x24d0…).
2. NETWORK: **Base Mainnet, chainId 8453 (0x2105)** — проверено живым
   eth_chainId 2026-10-04. Рядом в списке Base Sepolia = 84532 (0x14a34) —
   не перепутать: у них похожие имена и один провайдер RPC-эндпоинтов.
3. Contract: `build_ReleaseLog.bin` (solc 0.8.24, артефакты рядом с этим файлом).
4. Deploy → записать адрес и tx-хэш в таблицу ниже.
5. Genesis: вызвать `publishFingerprint(...)` тем же ключом (см. genesis-вызов
   Sepolia-деплоя; PGP fingerprint `87289542A1FB9A9AEA60974BEEEAD3348C93D91E`).
6. Сообщить адрес агенту → патч `DEFAULT_CONTRACTS.base` в
   `product/src/onchain.js` → коммит (это часть релизного коммита 1.0.0).

## Таблица (заполнить при деплое)

| Parameter | Value |
|---|---|
| Contract | ___ (mainnet Base) |
| Genesis tx | ___ |
| Explorer | https://basescan.org/address/___ |

## Первый пин 1.0.0 (после npm publish)

```bash
sha256sum rugsnare-1.0.0.tgz
node -e "import('./product/src/keccak.js').then(m=>console.log(m.keccak256('1.0.0')))"
# Remix → At Address (mainnet-адрес) → pin(versionKey, artifactHash, "1.0.0")
node product/src/cli.js verify rugsnare-1.0.0.tgz --version 1.0.0 --chain base   # VERIFIED
```

Проверка на обоих цепях после релиза:
`verify --chain base-sepolia --version 0.5.1` (история) и `verify --chain base --version 1.0.0` (текущий).

## Развёрнуто: Base Mainnet (2026-10-04)

| Parameter | Value |
|---|---|
| Contract | `0x78406c32F2054C7DF91aD0A2C258Ad0936838B1e` |
| Network | Base Mainnet (chainId 8453 / 0x2105) — проверено eth_chainId |
| Deploy tx | `0xaa1a44fe8167ac6e8090900b833f58467d2422dd351604e6d2431be5ebb89d56` (block 52173115, gas 465088) |
| Genesis tx | `0x98d7bfca0247c74431c0ff6f2d47e7e661ff34cdc64a54eb5f164e306e9e7c44` (block 52173180, gas 24886) |
| Pin 1.0.0 tx | `0x3be565297e9805c197ad38486b40f36e65b47d1dcb19371fa3526e68b121d2ee` (block 52173201, gas 70617) |
| Signer | `0x24d0A3d0562CF4A62E5decAEB77356B51514258e` |
| Genesis fingerprint | `87289542A1FB9A9AEA60974BEEEAD3348C93D91E` (same as Sepolia) |
| Explorer | https://basescan.org/address/0x78406c32F2054C7DF91aD0A2C258Ad0936838B1e |
| Sourcify | Verified ✓ |
| Note | Same contract address as Base Sepolia — same sender + same nonce on both chains = same CREATE address (deterministic deployment). |

### Post-pin string check (1.0.0) — PASSED

Decoded input from the transaction:
```json
{
  "bytes32 versionKey": "0x06c015bd22b4c69690933c1058878ebdfef31f9aaae40bbe86d8a09fe1b2972c",
  "bytes32 artifactHash": "0x39c0b9a7ba49ec709f24bc6f5562724e8574684f76df7b0b3ffd39977fff7a6d",
  "string version": "1.0.0"
}
```
**String = "1.0.0"** — correct. (Erratum 0.5.1 pinned the string "0.5.0"; lesson incorporated.)

## Пин 1.0.1 (2026-10-04)

| Parameter | Value |
|---|---|
| Pin tx | `0x8c3eb166290512c9fb002b3b73a173c9c4415dd5644458cfaa9631e6f4e48a95` (block 52177403) |
| artifact sha256 | `7630d7be09d74f209c8d48808fafbe8511886858208cfe83e07886fb1b382fbe00` (= unpackedSize реестра) |
| versionKey | keccak256("1.0.1") |
| Signer | `0x24d0A3d0562CF4A62E5decAEB77356B51514258e` |
| Тег-парити | v1.0.1 = publish-коммит = npm gitHead = `3c190ce7` (разрыв О31 закрыт) |
| Проверка | `npx rugsnare verify rugsnare-1.0.1.tgz --version 1.0.1 --chain base` → VERIFIED |

Пост-пин чек строки (decoded input): versionKey keccak("1.0.1"), artifactHash `7630d7be…82fbe00`, строка `"1.0.1"` — пройден.

## Пин 1.1.0 (2026-10-07)

| Parameter | Value |
|---|---|
| Pin tx | `0xa8ef0d161c4654c48f445ff6774891112d403bfc483641cbeb04d67f75c447ff` (block 52299306, index 60) |
| artifact sha256 | `21b23f9dd5b64f81a3639775581726cdb56b502a580429b774428a8422e9d335` (= published dist bytes) |
| versionKey | keccak256("1.1.0") = `0x6815ba53416ba06aff1932cc76b3832272bafab9bc8e066be382e32b06ba5546` |
| npm | rugsnare@1.1.0, gitHead `cdc9a7b6` (= релизный коммит, тег-паритет), dist.shasum `f11b2d85...` |
| Проверка | `npx rugsnare verify rugsnare-1.1.0.tgz --version 1.1.0 --chain base` → VERIFIED (18:47 local) |

Пост-пин чек строки: topics[1]=versionKey ✓, data=artifactHash+"1.1.0" ✓ (лог из Remix).

## Исторический чек-лист релиза

Начиная с 1.10.1 действует [обновлённый порядок выпуска](../../DEPLOY.md). Основная проверка использует Sigstore. Запись в Base опциональна. Для воспроизводимости прежних выпусков далее сохранены исходные инструкции.

1. `package.json` version + `product/CHANGELOG.md` запись с датой
2. **README (корень): секция Status & roadmap** — строка новой версии добавлена, «Later» не содержит уже вышедшего
3. README×2 + сайт: счётчик тестов синхронизирован с фактическим прогоном
4. `site/latest-native.txt` = версия native-бинарников в Release-ассетах
5. Тег = publish-коммит = npm gitHead; Base-пин: sha256 тарболла, versionKey, строка версии.
   Урок 1.3.0 (автоклав-63): gitHead вшился пустым, потому что финальный pack делался ДО релизного коммита.
   Правило: финальный `npm pack` (артефакт для пина) выполняется ИЗ git-checkout релизного
   тега с чистым деревом, ПОСЛЕ коммита и тега - тогда npm вшивает gitHead, и тройка
   «тег = gitHead = артефакт» сходится формально. Если порядок всё же нарушен - как в 1.3.0 -
   эквивалентность доказывается byte-identical репродукцией автоклава из тегового дерева
   (сильнее gitHead: реестр его не проверяет, sha256 пинается он-чейн).
6. `product/server.json` = версия релиза (MCP Registry)

## Пин 1.2.0 (2026-10-11)

| Parameter | Value |
|---|---|
| Pin tx | `0x5c3557b52db98523735dd5bbd867f8fff37706af211967731e76e948a8254b13` (block 52481123, index 686) |
| artifact sha256 | `68d08748f9a64bc5b4f0885e9c27e7d5713379d6151ce04aac5c2d7af1b607ae` |
| versionKey | keccak256("1.2.0") = `0xe374587661e69268352d25204d81b23ce801573f4b09f3545e69536dc085a37a` |
| npm | rugsnare@1.2.0, gitHead `3cd65718` |
| Проверка | `npx rugsnare verify rugsnare-1.2.0.tgz --version 1.2.0 --chain base` -> VERIFIED (23:47 local) |

## Пин 1.5.0 (2026-10-19) - ОПУБЛИКОВАНО И ЗАПИНЕНО

| Parameter | Value |
|---|---|
| Pin tx | `0xc3c917a98cad43979493fc2be214f4cc22759246958f485b51b1cc9e17e35bc0` (block 52802100) |
| Event check | topics[1]=versionKey `0x092b988c...` ✓, data=artifactHash `0x821d8fbb...` + "1.5.0" ✓ (Basescan Write Contract; логи сняты через publicnode RPC - mainnet.base.org молча отдал 0 и затем зарейтлимитил) |
| artifact sha256 | `821d8fbbf8e161cdfa85848a46c5ac641003a7070796f10a91f731e2305953ef` (коммит 003ad067 = тег v1.5.0; гейт: 43 файла, mimosa/ключи не протекли) |
| versionKey | keccak256("1.5.0") = `0x092b988ce2731e93f05b9357ef9bbe13b77e6cc24a98a2ca37e296923b58704d` |
| npm | rugsnare@1.5.0 published 2026-10-19; registry dist.shasum `20a5751d14e12e89a0af9e64fe04291143fd194a`, integrity `sha512-0FB1yG36...G30xIw==` (обе = прогнозу упаковки); CDN ~7 мин; CDN-тарболл = артефакту байт-в-байт; npx smoke ok |
| Проверка | `node product/src/cli.js verify <CDN-tarball> --version 1.5.0 --chain base` -> **VERIFIED** (pinned at 2026-10-19T07:05:47Z) |

Состав релиза: R14 outputHash, R13-full resources/read, annotations.title + icons в
toolHash (policyVersion bump rugsnare-1.5.0, все свои пины пересканированы и
переподписаны), R35 MIRRORED + R36 --openapi crosscheck (autoclav-79 фикс пустого
schemaChanges), R37 --prune, A19 (платёжные креды) + A20 (скрытые директивные блоки,
FORCED; autoclav-81: comment-рука сужена до директивного словаря - маркеры сборки и
линтер-прагмы чисты; закрыты обходы атрибуты/дефисы/ChatML/markdown-ref/незакрытый),
CI badge + GitHub Action + PR-рендерер + Smithery .mcpb, P1/P2 preverification фиксы,
восстановлены pins.sig (root + corpus/01, утраченные в v1.4.3). JS 384/384.
Релизный конфликт gh resolve на awesome-mcp-servers (второй remote) - обойдён -R.

## Пин 1.4.3 (2026-10-17) - ОПУБЛИКОВАНО И ЗАПИНЕНО

| Parameter | Value |
|---|---|
| Pin tx | `0x04354ca5de51e67a5b977d88720b03d76a074d5ab7f11c80036bd3f940e095e8` (block 52706667) |
| Event check | topics[1]=versionKey `0x62a7d083...` ✓, data=artifactHash `0x57483327...` + "1.4.3" ✓ (Basescan Write Contract) |
| artifact sha256 | `574833273fb22bb306ced01c8c0057507ba426785d0c0f70da774e65d3006727` (теговый worktree v1.4.3=06998c98; гейт: 42/0, двойная сборка) |
| versionKey | keccak256("1.4.3") = `0x62a7d083420caa3116e736d7d542f3e34460a3e7c8ec67264b1eb7c094260e1b` |
| npm | rugsnare@1.4.3 published 2026-10-17; CDN-тарболл = артефакту байт-в-байт |
| Проверка | **VERIFIED** (02:04:41 UTC, via publicnode RPC - mainnet.base.org rate-limited) |

Состав: POLICY stop-rule (§3.1) - POLICY единственная находка, ноль tool-классов,
exit 1, hint "re-run after scan". JS 359/359.

## Пин 1.4.2 (2026-10-14) - ОПУБЛИКОВАНО И ЗАПИНЕНО

| Parameter | Value |
|---|---|
| Pin tx | `0x9befe1218ccdf400264287f1917c9f7bee7400a8cf623b333adfb580d86f464f` (block 52600809) |
| Event check | topics[1]=versionKey `0xe4c52b33...` ✓, data=artifactHash `0xd3f9d643...` + "1.4.2" ✓ (через Basescan Write Contract) |
| artifact sha256 | `d3f9d643a0f82652422685b7bbdfe2f045290f111fe0ad4001969d1e9ef2a71a` (теговый worktree v1.4.2=e7c0bb30; гейт: 42/0, двойная сборка) |
| versionKey | keccak256("1.4.2") = `0xe4c52b330ac918ecd3087eee29205db51f5893be7589440ae71e8879e39688b4` |
| npm | rugsnare@1.4.2 published 2026-10-14; CDN-тарболл = артефакту байт-в-байт |
| Проверка | `npx rugsnare verify rugsnare-1.4.2.tgz --version 1.4.2 --chain base` -> **VERIFIED** (15:16:05 UTC) |

Состав: §7 byte-stability для skills (skip-guard в pinAllSkills), prompts/resources
(skip-guard в cmdScan), Go-лаунчер синхронно. JS 359/359.

## Пин 1.4.1 (2026-10-14) - ОПУБЛИКОВАНО И ЗАПИНЕНО

| Parameter | Value |
|---|---|
| Pin tx | `0x2e4909417f8c735b66854d4df8ce7515855fc833c4c01a1370df431fb1302a2d` (block 52591536) |
| Event check | topics[1]=versionKey `0x7015c1a4...` ✓, data=artifactHash `0x37cbf185...` + "1.4.1" ✓ (через Basescan Write Contract - основной канал для всех будущих пинов) |
| artifact sha256 | `37cbf1853015c3864b6cf73ac701bae2dfdfd77aa884e44b944199d0e51fc80e` (пак ИЗ тегового worktree v1.4.1=40b15857; гейт: 42 файла, двойная сборка байт-в-байт) |
| versionKey | keccak256("1.4.1") = `0x7015c1a48403d132ad83884b326109f1b309c42f752b2abd1db79522ee074673` |
| npm | rugsnare@1.4.1 published 2026-10-14 (dist.shasum `3bc326bb...`; CDN-тарболл = артефакту байт-в-байт, 42 файла) |
| Проверка | `npx rugsnare verify rugsnare-1.4.1.tgz --version 1.4.1 --chain base` -> **VERIFIED** (10:06:59 UTC; тарболл скачан с CDN) |

Состав: skills pin path relative (PIN-SPEC §2, фикс утечки абсолютных путей и
байт-стабильности между каталогами), legacy-fallback для старых пинов в JS и Go,
CLI-интеграционный тест на ноль абсолютных путей. JS 357/357.

## Пин 1.4.0 (2026-10-13) - ОПУБЛИКОВАНО И ЗАПИНЕНО

| Parameter | Value |
|---|---|
| Pin tx | `0xd8fa42c1754168d34ab8be072b2bb38fa6ab1d32cda2127dd22528c8ce970d8d` (block 52565309) |
| Event check | topics[1]=versionKey `0x649061b8...` ✓, data=artifactHash `0xc78018cc...` + "1.4.0" ✓ (через Basescan Write Contract - контракт верифицирован на Base этим же вечером: solc 0.8.24, evmversion=paris, без оптимизатора; Remix лежал) |
| artifact sha256 | `c78018cc4084f1e5bc3b654fb2c17fb86c35b74170f13737f58fb32d7d7f4ed2` (пак ИЗ тегового worktree v1.4.0=0da0b928, чистое дерево - урок 1.3.0 про gitHead исполнен; гейт: 42 файла, .mimosa 0, двойная сборка байт-в-байт) |
| versionKey | keccak256("1.4.0") = `0x649061b8d3f3b9c5692fcbef47cba88c670a745e17e5297d42ddc0aa82ab1129` |
| npm | rugsnare@1.4.0 published 2026-10-13 (dist.shasum `664310a93e2f4148619d62b9229dbfd9df1dbcbb`, integrity `sha512-kcSt1...`; CDN-тарболл = артефакту байт-в-байт, 42 файла). gitHead не вшит (npm не считает его при publish готового tgz; эквивалентность тегу доказана паком из тегового worktree) |
| Проверка | `npx rugsnare verify rugsnare-1.4.0.tgz --version 1.4.0 --chain base` -> **VERIFIED** (19:32:45 UTC; тарболл скачан с CDN реестра) |

Состав релиза: PIN-SPEC v1.1 (identity+identityHash, policyVersion+POLICY, IDENTITY,
байт-стабильная сериализация; публичные обещания autogen#7353 и snyk#482), R31 paywall,
R30 hosted-feed (context7/deepwiki, первый живой улова за 40 минут), R32 provenance,
R34 entry-pinning, R33 EXPANDED-доступность, verify-дефолт Base Mainnet, approve-флип
(autoclav-67/68), JSON-фикс history-scan workflow. JS 354/354. Native: 1.3.0-native.1
(без изменений).

## Пин 1.3.0 (2026-10-12) - ОПУБЛИКОВАНО И ЗАПИНЕНО

| Parameter | Value |
|---|---|
| Pin tx | `0xe113adb2a118e880a53fd70eefe07f18be384180b490bd91d652806301178566` (block 52509708, index 571) |
| Event check | topics[1]=versionKey `0x6a08c3e2...` ✓, data=artifactHash `0xaf5286af...` + "1.3.0" ✓ (лог Remix) |
| artifact sha256 | `af5286af49be0612ace7cb4ba5de443f680560f4ef6411f5a3704a814bf82fe1` (гигиен-гейт: 42 файла, .mimosa исключён негацией в package.json files) |
| versionKey | keccak256("1.3.0") = `0x6a08c3e203132c561752255a4d52ffae85bb9c5d33cb3291520dea1b84356389` |
| npm | rugsnare@1.3.0 published 2026-10-12 12:29 UTC (PUT принят 12:26, time["1.3.0"] в реестре 12:29:10Z; dist.shasum `d5f4aee0f438de8d9da1795c7a1027d6041881fe`, integrity `sha512-0KXR2...TKlQ==` - оба совпали с прогнозом автоклава-62). gitHead не вшит: финальный pack сделан до релизного коммита; эквивалентность артефакта тегу `v1.3.0`=`1551e5b2` доказана byte-identical репродукцией автоклава-62 из помеченного дерева (sha256 `af5286af...`) - сильнее gitHead, который реестр не проверяет |
| Проверка | `npx rugsnare verify rugsnare-1.3.0.tgz --version 1.3.0 --chain base` -> **VERIFIED** (12:39:23 UTC; тарболл скачан с CDN реестра, sha256 = пину) |

История sha: `5331c37e...` (первый pack, 43 файла - внутри оказался src/.mimosa/hook-status
от Mimosa-хука; поймано автоклавом-60), `a11a27c5...` (правки чек-листа-60),
`1fd9668a...` (фиксы перепрогона), финал `af5286af...` (счётчик тестов 336 в README пакета).
Фиксы перепрогона: эквивалентность additionalProperties true/{}/absent (27 ложных
BREAKING на chrome-devtools), прокидка history --timeout, грейд R4-свапов как NOTATION.

Состав релиза: R21 (рекурсивный schemaDiff), R2/R4/R5 (router-union), R25 (корневая skills/),
R26 (advisory parity), R27 (.agents/skills), ATR cross-references, фиксы перепрогона.
JS 336/336, Go ok. Native: 1.3.0-native.1 (R25+R27 в таблице локаций).
Открытая находка перепрогона: плавающая zod-зависимость переписывает контракт сервера
без релиза сервера (mongodb 2.1.2) - R32 в docs/future.md.
