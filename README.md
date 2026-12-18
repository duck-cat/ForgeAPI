# API Mock Studio 1.1.0

## Update the existing extension
1. Export your current mocks as a backup.
2. Extract this archive. To preserve the existing Chrome extension ID and its saved data, replace the files in the original unpacked extension folder (including the new matching.js file).
3. Visit chrome://extensions/ and click Reload on API Mock Studio. Reopen the dashboard from the application tab.

## Request-body matching
New mocks use the full URL, HTTP method and request body. Two POST requests to the same URL with different JSON values may have different saved responses. JSON whitespace and object key ordering are ignored; array ordering and non-JSON text are significant. An empty request body is different from an empty object. URL query parameters must still match exactly.

To edit a match, open the rule under Saved mocks and modify Match request body. You can explicitly choose URL + method only to match any body. Exact-body mocks take precedence over any-body mocks. Existing v1.0 rules without matchBody continue to work as any-body rules. Turn off or delete such broad rules if you want unmatched request bodies to reach the real server.

## Add multiple recorded APIs
1. Start recording and trigger requests from your application.
2. Wait for the requests to complete. Check the boxes next to the desired API rows, or use Select visible to select all eligible rows currently shown by the search.
3. Click Add selected to mocks. Duplicate URL/method/body combinations are skipped, and existing edited responses are preserved. The saved rules are individually enabled; click Enable mocking to activate interception for the connected tab.
4. Open each saved rule to edit response body, status code, status text or headers.

## Delete multiple mocks
Open Saved mocks, check the desired rules (or Select visible), click Delete selected mocks and confirm. Selection remains when you change the search filter, so the counter includes selected items hidden by the filter. Clear resets selection.

## Limitations
- Records Fetch/XHR traffic on the attached application tab, up to 300 requests. Binary/multipart or unavailable bodies are not reliably captured. Bulk creation requires complete responses and known request bodies. For unavailable bodies, inspect and manually enter the body or explicitly choose any-body matching.
- If the interception cannot fulfill a request, it falls back to the normal network request. Use a development/test environment, particularly for write operations.
- Recorded and saved headers/bodies may contain private data. Export only configurations that are safe to share.
- JavaScript syntax and simulated Chrome debugger/storage tests passed; live Chromium integration could not be tested in the build environment.
