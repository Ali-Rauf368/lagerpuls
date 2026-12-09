# Apache NiFi integration

NiFi moves data from the outside world into Lagerpuls. The app exposes three idempotent
endpoints. NiFi does the collecting, converting, routing and retrying.

| Source (examples) | NiFi does | Lagerpuls endpoint |
|---|---|---|
| Supplier delivery notes (ASN) as CSV on SFTP, or EDI DESADV | fetch → CSV → JSON → group by `asn_id` | `POST /api/ingest/asn` |
| Handheld scanner cycle counts (Zebra, file drop or HTTP) | validate → JSON | `POST /api/ingest/stock-count` |
| Cold-store sensors over MQTT | batch 1 min → JSON | `POST /api/ingest/telemetry` |

Every call needs the header `X-Api-Key: $NIFI_API_KEY` and a unique `externalId`.
Sending the same `externalId` again returns `"duplicate": true` and books nothing, so NiFi can retry safely.
Business errors (unknown SKU, over-delivery…) return `4xx`, are recorded as `rejected`
(visible on the **NiFi inbound** page), and should go to NiFi's failure relationship for a person to fix.

## Flow: supplier ASN from SFTP

```
ListSFTP ─► FetchSFTP ─► ConvertRecord ─► PartitionRecord ─► JoltTransformJSON ─► InvokeHTTP ─┬─ 2xx ─► LogAttribute
 (*.csv)                 CSVReader →       by /asn_id        CSV rows → ASN         POST        ├─ 4xx ─► PutFile (rejected/)
                         JsonRecordSetWriter                  payload                /api/ingest ├─ 5xx / timeout ─► RetryFlowFile ─► (back to InvokeHTTP)
                                                                                     /asn        └─ failure ─► same as 5xx
```

Processor settings:

- **ConvertRecord**: CSVReader with `Value Separator = ;` and `Treat First Line as Header = true`, written by JsonRecordSetWriter.
- **PartitionRecord**: `asn_id = /asn_id`, giving one FlowFile per delivery note.
- **JoltTransformJSON** (shift spec):
  ```json
  [{ "operation": "shift", "spec": { "*": {
      "asn_id": "externalId", "warehouse": "warehouse", "po_number": "poNumber",
      "sku": "lines[&1].sku", "barcode": "lines[&1].barcode", "quantity": "lines[&1].quantity",
      "lot": "lines[&1].lot", "expiry_date": "lines[&1].expiryDate" } } },
   { "operation": "cardinality", "spec": { "externalId": "ONE", "warehouse": "ONE", "poNumber": "ONE" } },
   { "operation": "modify-overwrite-beta", "spec": { "source": "${sftp.remote.host}/${filename}" } }]
  ```
- **InvokeHTTP**: `HTTP Method = POST`, `HTTP URL = ${LAGERPULS_URL}/api/ingest/asn`,
  header `X-Api-Key = ${LAGERPULS_API_KEY}` (keep it in a Parameter Context marked *sensitive*), `Content-Type = application/json`.
- **RetryFlowFile**: up to 5 retries with penalty back-off. When retries run out, send the FlowFile to the failure queue.

The other two flows follow the same pattern:
- **ConsumeMQTT → MergeRecord (1 min) → JoltTransformJSON → InvokeHTTP `/telemetry`**
- **ListenHTTP → ValidateRecord → InvokeHTTP `/stock-count`**

## Try it without NiFi

`samples/` holds one payload of each kind, exactly as the flows above produce them:

```bash
./nifi/send-samples.sh http://localhost:4100 dev-nifi-key
```

Run it twice: the second run shows the idempotency (`"duplicate": true`).

## Run NiFi

```bash
docker compose --profile nifi up -d
```

Then open https://localhost:8443/nifi and sign in as `admin` with the password from `.env`.
NiFi needs about 2 GB of RAM. `samples/` is mounted at `/opt/nifi/inbox-samples`.
