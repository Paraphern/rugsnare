# Volunteer for a RugSnare research check

We are looking for three to five independent groups to check the review exercise. A separate study needs a steward and maintainers who can contribute historical metadata. Participation is voluntary. No live MCP connection, commercial trial or repository access is required.

## Choose a role

| Role | Contribution | First step |
| --- | --- | --- |
| `review-v1` | Implement the written decision rule in any language for 192 synthetic rows | Use the [instructions](PARTICIPANT.md) and [input file](review-v1.jsonl). Record prior exposure before comparing answers. |
| `steward` | Keep the sample, labels and dated receipts separate from the evaluating team | Read the [proposed design](../../docs/research/diagnostic-study.md). Disclose prior involvement or conflicts. |
| `metadata` | Help document two or more published releases of one MCP package | Initially report only whether complete static catalogs, release dates and reuse permission are available. |
| `operator` | Tell us how you review an ordinary upgrade | Use the [separate operator pilot](https://github.com/Paraphern/rugsnare/issues/62). |

**To express interest**, leave only the role on [draft PR #86](https://github.com/Paraphern/rugsnare/pull/86) or contact [releases@rugsnare.com](mailto:releases@rugsnare.com) with subject `RugSnare research` and your role. English and Russian are welcome. Agree on a private return route and permitted use first. Never post submissions, identities of other participants, logs, catalogs, endpoints or credentials in the thread. Do not send files with the initial message.

An expression of interest is separate from consent to participate or publish. Withdrawal is possible through the same contact. Disclose sponsorship and relevant prior exposure. Retain the original results, including errors and abstentions. A contribution does not imply endorsement or adoption.

## Check the open exercise without scoring it

The input and instructions are sufficient. Download the raw files as `review-v1.jsonl` and `PARTICIPANT.md`. Optional [check_packet.py](check_packet.py) requires only Python 3.12 and the standard library. Save it next to those two files. No reference labels or registration are needed to check the packet.

```sh
python3 -B check_packet.py
# Once your implementation has produced a decision for each row
python3 -B check_packet.py answers.jsonl method.txt
```

The second command prints a receipt. It checks row IDs, decisions and a nonempty method record, then hashes the exact response and method bytes. Keep the receipt and both files private. Arrange for a separate custodian to record the original `participant_sha256` before reviewing the comparison. The input file and instructions accept Windows or Unix line endings. Changing even line endings in the returned files changes the receipt.

When the original receipt is available, the coordinator can verify the exact files before running the [comparison procedure](METHOD.md#run-the-open-exercise-with-a-separate-implementation).

```sh
python3 -B check_packet.py answers.jsonl method.txt --verify "$PARTICIPANT_SHA"
```

The participant receipt binds two returned files to the open packet. The coordinator's separate commitment additionally pins the comparison software. Preserve both. A receipt alone establishes neither when the work happened nor who did it. The fixtures and rules are public. This is an open implementation exercise. It contributes no new release families to the separate study.

Укажите в [обсуждении](https://github.com/Paraphern/rugsnare/pull/86) только роль. Данные и ответы оставьте у себя до согласования закрытого канала. Участие и разрешение на публикацию согласуются отдельно.

Prepared with AI assistance.
