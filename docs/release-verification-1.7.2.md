# RugSnare 1.7.2 release record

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

Verify in a clean directory:

```sh
npm pack rugsnare@1.7.2
sha256sum rugsnare-1.7.2.tgz
npx --yes rugsnare@1.7.2 verify rugsnare-1.7.2.tgz --version 1.7.2 --chain base
npm init -y
npm install --ignore-scripts --save-exact rugsnare@1.7.2
npm audit signatures
```
