# Handoff for the ARCHIDOC agent — Réserves & défauts feed for OUVRO (v1)

OUVRO now has a read-only "Réserves & défauts" screen. It is built and tested against fixtures, and today it shows "feature not yet available" because these two routes are not deployed on ARCHIDOC. Please implement them exactly as below. OUVRO never writes to these routes.

## 1. Authentication and transport
- Server to server only. OUVRO's backend sends `Authorization: Bearer <OUVRO_API_KEY>` (the same key as the existing intake routes).
- No redirects: OUVRO treats any redirect as a failure.
- OUVRO times out after 15 seconds.
- Responses must be `Content-Type: application/json`.

## 2. List endpoint
`GET /api/ouvro/projects/{projectId}/pv-items`

Optional query parameters (both must be supported; invalid values → 400):
- `type=reserve|defaut` (omitted = both types)
- `scope=open|all` (omitted = open)
  - `open` = status_group `open` **and** `to_verify`
  - `all` = also `lifted`

OUVRO currently calls `?scope=all` with no `type` (one request gives both tab counts; it filters locally).

### Response (200)
```json
{
  "version": 1,
  "project_id": "588a7042-d69c-4737-9766-159f0258bf0d",
  "total": 1,
  "generated_at": "2026-12-10T09:00:00Z",
  "items": [
    {
      "id": 412,
      "type": "reserve",
      "title": "Joint silicone manquant",
      "description": "Douche SDB 1, côté paroi",
      "location": "Salle de bain 1",
      "lot_code": "PLB",
      "lot_name": "Plomberie",
      "contractor_id": 42,
      "contractor_name": "Plomberie Martin",
      "severity": "minor",
      "status": "notified",
      "status_group": "open",
      "in_formal_pv": true,
      "due_date": "2026-12-20",
      "legal_deadline": null,
      "created_at": "2026-12-01T10:00:00Z",
      "updated_at": "2026-12-02T08:30:00Z",
      "origin": "ouvro",
      "local_id": "snag_1733047200000_ab12",
      "media": [
        { "index": 0, "file_name": "IMG_0012.jpg", "mime_type": "image/jpeg",
          "media_type": "photo", "duration_seconds": null, "size_bytes": 2310455 }
      ]
    }
  ]
}
```

### Strict rules (one violation rejects the whole response)
| Field | Rule |
|---|---|
| `version` | number `1` |
| `project_id` | string, exactly equal to the `{projectId}` in the path |
| `total` | must equal `items.length` (no pagination; return every matching item) |
| `items` | array (empty array is valid) |
| `id` | integer |
| `type` | `reserve` or `defaut` |
| `title` | string, **never null** (use `""` if empty) |
| `status` | string, never null. Known: identified, notified, in_progress, disputed, resolved, verified, closed. Unknown values are shown as-is with a neutral badge |
| `status_group` | `open`, `to_verify` or `lifted`, never null |
| `severity` | `minor`, `major`, `critical` or null |
| `in_formal_pv` | boolean or null |
| `origin` | `ouvro`, `archidoc` or null |
| `contractor_id` | string, number or null |
| `description`, `location`, `lot_code`, `lot_name`, `contractor_name`, `due_date`, `legal_deadline`, `created_at`, `updated_at`, `local_id` | string or null (may also be omitted) |
| `media` | array, **always present** (use `[]`) |
| `media[].index` | integer ≥ 0, unique per item, stable (used in the file URL) |
| `media[].media_type` | `photo`, `video` or `audio` |
| `media[].file_name`, `media[].mime_type` | string or null |
| `media[].duration_seconds`, `media[].size_bytes` | number ≥ 0 or null |
| `generated_at` | optional, string or null |

Extra fields (for example `counts`) are allowed and ignored.

Dates: ISO 8601. Date-only values (`YYYY-MM-DD`) are fine for `due_date` and `legal_deadline`.

`contractor_name` null or empty → OUVRO groups the item under "Non assigné".

### `local_id` (important)
When a réserve or défaut was created from OUVRO, echo back the exact `localId` OUVRO sent at creation. OUVRO uses it to hide its local copy and show only the ARCHIDOC version. Without it, the item appears twice (once with an "En attente d'envoi" badge). Items created in ARCHIDOC: `null`.

## 3. Media link endpoint
`GET /api/ouvro/projects/{projectId}/pv-items/{id}/media/{index}`

Response (200):
```json
{ "url": "https://storage.googleapis.com/...signed...", "expires_in_seconds": 300 }
```
- `url` must be `https://` (or `http://`) with no username/password in it.
- A new short-lived link on every call. OUVRO never stores links; it calls this each time a file is shown, including up to 3 photo thumbnails per visible card, so keep it fast and do not rate-limit it tightly.
- Formats that play on iPhone: photos JPEG/PNG (HEIC ideally converted), video MP4 (H.264/AAC), audio M4A/AAC or MP3. A small thumbnail variant would help later but is not required.

## 4. Errors
| Case | Response |
|---|---|
| Bad or missing key | 401 (JSON) |
| Unknown project, item or media index | **404 with a JSON body**, e.g. `{"error":"PROJECT_NOT_FOUND"}` |
| Temporary failure | 503 (JSON) |
| Invalid `type`/`scope` | 400 (JSON) |

A 404 **without** JSON (Express's HTML "Cannot GET") is how OUVRO detects that the route is not deployed. Never return HTML for a real "not found". Any other status is shown in OUVRO as "temporarily unavailable, retry".

## 5. Smoke test after deploy
```bash
curl -s -H "Authorization: Bearer $OUVRO_API_KEY" \
  "$ARCHIDOC/api/ouvro/projects/<projectId>/pv-items?scope=all" | jq '.version, .total, (.items|length)'
curl -s -H "Authorization: Bearer $OUVRO_API_KEY" \
  "$ARCHIDOC/api/ouvro/projects/<projectId>/pv-items/<id>/media/0"
curl -s -i -H "Authorization: Bearer $OUVRO_API_KEY" \
  "$ARCHIDOC/api/ouvro/projects/does-not-exist/pv-items" | head -5   # expect 404 + JSON
```
Please confirm when both routes are live, and send one real sample response (one project with at least one photo, one video and one audio item) so OUVRO can verify it against these rules.
