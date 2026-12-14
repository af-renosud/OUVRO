# Note for the ARCHIDOC agent: Réserves & défauts feed, live check (14 December 2026)

## Result: the connection works. No required change.

On 14 December 2026 OUVRO checked the live routes, through its own server and the OUVRO API key, on project `588a7042-d69c-4737-9766-159f0258bf0d`:

| Check | Result |
|---|---|
| `GET /api/ouvro/projects/{id}/pv-items?scope=all` | 200, 213 items (210 réserves, 3 défauts). Passes every OUVRO contract check. |
| `?scope=open` | 90 items, only `open` and `to_verify`. Correct. |
| `local_id` | 154 of the 154 items with `origin: "ouvro"` return OUVRO's `snag_…` reference. Correct: OUVRO will not show them twice. |
| Media link for a photo (item 34, index 1) | 200, a Google Cloud Storage link that expires in 300 seconds. The file downloads (about 1 MB). |
| Media link for a video (item 34, index 0) | 200. The file streams as `video/mp4`. |
| Unknown project | 404 with a JSON body. Correct. |

## Optional improvements (please reply before changing anything)
1. **Missing `mime_type` on some photos.** Some photos return `mime_type: null`, for example item 396, media 1 to 3 (`image.jpg`). OUVRO still shows them, but please fill in the real type when it is known.
2. **`size_bytes` is null for videos.** When it is filled in, OUVRO can show the file size ("12 Mo") before someone on site starts a download on mobile data.
3. **Audio.** This project has no audio files, so audio is untested. When an item with an audio note exists, please tell us which project it is in. M4A/AAC or MP3 play on iPhone.
4. **Thumbnails (later).** Cards currently load the full-size photo for each thumbnail, about 1 MB each. A small thumbnail variant, for example `GET .../media/{index}?variant=thumb` returning a link to an image of roughly 300 px, would make lists faster on site. This is not urgent. If you add it, tell us the exact route and we will adopt it.

## Please keep stable
- The route paths, the snake_case field names and `version: 1`.
- `total` equal to the number of items, with every item returned (no pagination).
- `title`, `status`, `status_group` and `media` are never null.
- A 404 with a JSON body for an unknown project or item. A 404 that is HTML (a "Cannot GET" page) is how OUVRO detects that the route is not deployed.
- Echo `local_id` on every item created from OUVRO.

If any of these must change, set `version: 2` and tell us first. OUVRO deliberately rejects responses that don't match the contract, so that it never shows wrong data on site.
