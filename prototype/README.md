# Aria AI • Phase 0.13

Local Aura Skincare voice experiment. Use a current desktop Chrome or Edge, headphones, Node 22.22.3 and npm. Use mock data only. Microphone audio goes to Gemini while connected.

## Start in PowerShell

From the prepared machine, run

```powershell
Set-Location 'D:\04_Projects\aria-ai\prototype'
npm.cmd start
```

Open http://127.0.0.1:3013 in the browser. Use this exact origin. Click Start Call, grant microphone access, wait for Listening and speak first. End Call releases the mic. Ctrl+C stops Node.

For a fresh installation with the root .env already configured, run

```powershell
Set-Location 'D:\04_Projects\aria-ai'
npm.cmd ci
Set-Location .\prototype
npm.cmd ci
npm.cmd test
npm.cmd start
```

The server uses Node's --env-file=../.env with GEMINI_API_KEY. The prototype uses gemini-3.1-flash-live-preview by default. The original GEMINI_LIVE_MODEL in the root file is unchanged and deliberately bypassed. Set $env:ARIA_LIVE_MODEL='gemini-2.5-flash-native-audio-latest' before launch to compare the original model. Remove-Item Env:ARIA_LIVE_MODEL restores the prototype default. Restart Node after any changes. Port 3000 had an older relay incompatible with the new messages. Use port 3013. No credentials belong in public/. No database or recording store. Transcripts may include phone digits and remain visible until a new call or preview. Reload to clear the event history.

## Data flow

1. Express serves only public/ on IPv4 loopback. The ws endpoint /live checks Host and Origin. This is a local demo with no authentication. Do not expose it through a tunnel.
2. Browser getUserMedia requests mono, 48 kHz, automatic gain, echo cancellation and noise suppression. Actual track and context rates appear under the meter. A 64-tap low-pass filter with continuous integer phase converts the context rate to 16 kHz. The browser may also resample between device and context. Capture emits signed PCM16 in 320-sample frames (20 ms, explicit little-endian). The relay sends base64 PCM via sendRealtimeInput to one Gemini Live session per connection.
3. The parent project's @google/genai 3.12.0 defaults to v1 here, which returned HTTP 404. live.js selects v1beta explicitly. Audio modality, native automatic activity detection, both transcriptions, voice, instructions and a single function declaration are active.
4. The server handles get_order_details and sends the result with the call ID via sendToolResponse. Exact string matches ORD-103 and 1177 yield Processing. All other inputs give the same failure without status. This checks model-supplied arguments only. It cannot authenticate callers or guarantee that a model never guesses.
5. Binary 24 kHz PCM returns to an AudioWorklet. JSON carries transcripts, errors, settings and events. Listening, Thinking and Speaking reflect local audio activity. End Call, page exit and connection loss close the session and release browser resources.

## Controls and limits

- At 1x, Direct playback bypasses the old 45 ms lookahead. Uncheck it for comparison. Speed 0.7x–1.3x changes playback immediately. A small waveform similarity overlap-add processor changes duration with 20 ms hops, seeking a similar waveform before crossfading. Pitch is approximately preserved. Fast playback may outrun generation and pause. Slow playback builds a backlog. Artifacts and clipped endings are possible.
- Friendly, Formal and Empathetic use prompt instructions. During a call sendClientContent with turnComplete false adds a style request for the next response without asking for a standalone reply. Change it between turns. The event confirms submission only. Tone compliance is probabilistic and a change during generation may disrupt a turn.
- Kore and Aoede are configured at connection time. End the call to switch. Preview creates a separate real session using text input and the chosen voice, without a microphone. It consumes quota.
- Local interruption uses three consecutive frames above a noise-relative threshold bounded between −47 and −31 dBFS. It flushes the queue and suppresses unfinished old audio until Gemini reports interruption or turn completion. Gemini interruption also clears playback. Noise and echo can cause false stops. Soft speech can be missed.
- Last latency estimates milliseconds from the last above-threshold input frame (confirmed after 300 ms quiet) to the first output sample above 0.003 amplitude. The worklet reports its render time mapped through getOutputTimestamp when available, otherwise the context clock and output latency. This includes network, model and buffering time. Device buffering, noise, browser scheduling, pauses and different Gemini speech boundaries affect it. It is not an acoustic measurement. No value is computed for previews or unrecognized speech boundaries.
- Session limits, network failures and quota exhaustion require a new call. No automatic retries, persisted history or session resumption. Read Events for provider close codes, quota, permissions and tool outcomes.

## Checks and results

Run npm.cmd test inside prototype/ for offline checks. Run npm.cmd run probe for one real text-to-audio order lookup using the configured model and quota. The probe prints the transcript and byte counts. A successful probe requires a verified tool result followed by audio. Inspect the transcript for correctness.

- Thirteen offline tests cover verification, settings, error handling, capture, three speed and pitch checks with a 230 Hz signal, queue clearing and a local WebSocket relay with mock provider, origin checks and file isolation, PCM byte order, resampling, transcript assembly and direct playback.
- Historical Phase 0 results — Live Kore lookup returned Processing and 253,440 bytes after the tool. Aoede rejected 9999 and returned audio without disclosing status. Text-driven Hindi and Hinglish turns returned policy-consistent delivery and return answers. An early tone experiment retained a Friendly transcript tag after a change. Style instructions were subsequently refined.
- Earlier Phase 0 measurements — Muted Chrome with Playwright and simulated devices exercised preview, connect, speed and tone controls, hangup and reconnect. A synthesized English shipping question reached Gemini through the browser capture path. The reply correctly said ₹50 below ₹499. One run measured 5,131 ms and transcribed four hundred rupees as $400. A second browser run completed two synthetic questions in one call. With 0.7x and Empathetic selected, the second turn measured 7,914 ms and answered correctly but did not demonstrate clear empathy. Treat these as individual observations only.
- Physical microphone quality, acoustic latency, perceived pitch, voice differences and tone are unverified.

## Phase 0.13 measurements

All times in ms. Muted Chrome used synthetic speech as a fake microphone. No physical device or listening verification. The user's earlier physical observations were 3572, 9864 and 21472 (median 9864, maximum 21472, mean 11636). They are context, not a controlled comparison.

The Node benchmark replayed the same Windows synthetic voice asking the shipping cost of a 400 rupee order. PCM was paced in real time over one connection per row. First audio is measured from the last sample above 350 PCM units mapped to its send time to the first audio callback, excluding browser and playback. All comparisons use 20 ms frames, Kore and the same policy/tool prompt unless marked. Current sessions enable high speech-start sensitivity, 120 ms lookback and 400 ms provider silence. 2.5 also uses zero thinking budget. The 3.x runs use model defaults for thinking. Rows were collected before the final prompt wording refinements. Some sessions overlapped. These small runs are directional.

| Model and configuration | First audio by turn | Median | Max |
|---|---|---:|---:|
| 2.5 latest, original defaults | 4314 / 4754 / 7923 | 4754 | 7923 |
| 2.5 latest, tuned | 4202 / 6902 / 11277 | 6902 | 11277 |
| 2.5 latest, 300 ms silence | 3347 / 5399 | 4373 | 5399 |
| 2.5 latest, 500 ms silence, 40 ms frames | 5068 / 5611 | 5339.5 | 5611 |
| 2.5 latest, 100 ms frames | 4486 / 8119 / 10472 | 8119 | 10472 |
| 2.5 preview 12-2025 | 3831 / 5423 / 9128 | 5423 | 9128 |
| 3.1 Flash Live preview | 1083 / 1187 / 1036 | 1083 | 1187 |
| 3.8 Live | 1236 / 1377 / premature | 1306.5* | 1377* |

*Only two valid 3.8 responses. The third cut the question short. The 2.5 results reproduced mistranscription as dollars even without browser processing. This measures SDK, network, provider endpointing and generation together. It does not isolate server compute. The 3.1 responses preserved rupees. Provider text may arrive only around the end of speech.

For repeat tests with a non-sensitive mono 16 kHz PCM16 WAV (uses API quota), from prototype/ run

```powershell
node --env-file=../.env bench.js "C:\path\synthetic.wav" gemini-3.1-flash-live-preview 400 20 3
node --env-file=../.env bench.js "C:\path\synthetic.wav" gemini-2.5-flash-native-audio-latest default 20 3
```

The benchmark reads only the chosen fixture and prints transcripts. The app stores no recordings.

### Chrome measurements and diagnostics

- Two separate direct 1x runs on 3.1 measured 1145 / 1496 / 1356 and 1234 / 1182 / 1103 from detected end of speech to estimated output. Combined median 1208, maximum 1496. No growing delay in these short runs. The second run used a shorter reply instruction. An extra 0.7x interruption test measured 1238 and 1203 with local and provider interruption events.
- The second run's last turn showed 21 ms frame assembly and dispatch, 1 ms up, 302 ms local detection, 1053 ms relay-to-provider-and-back, 1 ms down, 47 ms playback and 1103 ms total. First transcript arrived 4012 ms after speech began. Values round independently. Detection is concurrent with streaming and included in the provider window. Do not sum all fields.
- Frame delay uses AudioContext time sampled against performance.now and includes the 20 ms block, filter and worklet dispatch. It excludes hardware input buffers. The server keeps a bounded ring of arrival timestamps, not audio. The browser identifies the last active frame after local silence. The relay measures first provider audio against that frame with its own monotonic clock. Local detection never gates mic upload. The browser measures total separately.
- One-way estimates use a clock offset calibrated with the minimum round-trip sync sample, assuming symmetric loopback. Resolution and jitter can produce negative estimates. Upload uses sync until an endpoint is available. The relay count is sampled once per second and normally trails sent frames. Frame gaps refer to worklet sequence discontinuities. Clipping counts input samples at or above 99.9% full scale. A few such samples do not establish audible distortion.
- Generation-scoped playback clears previous audio on interruption or new reply. A 30-second queued-audio ceiling and explicit socket backlog limits fail visibly. Interim input replaces the draft. Final text uses deltas with a cumulative-prefix heuristic. Identical short chunks can be meaningful repeated digits. Events without explicit boundaries remain ambiguous.

## Manual acceptance checklist

Use headphones. Record language, transcript, latency, tool events and perceived quality for each run.

- [ ] English — ask for shipping at ₹498 and ₹499 in consecutive turns. Expect ₹50 then free. Ask about an unknown policy and check that Aria avoids guessing.
- [ ] Hindi — ask “डिलीवरी में कितने दिन लगते हैं?” Expect 3–5 business days in Hindi.
- [ ] Hinglish — ask “Return ke liye product ki condition kya honi chahiye?” Expect seven days, unopened, unused and original packaging in natural Hinglish.
- [ ] Interrupt a long answer with a delivery question. Confirm the old audio stops, the queue stays clear and the new answer plays.
- [ ] Move speed through 0.7x, 1.0x and 1.3x during speech. Listen for pitch shifts, gaps and clipping.
- [ ] Repeat a question after each tone change in one call. Check the next answer, absence of unsolicited replies and whether context survives.
- [ ] Preview both voices. Start and end separate calls with each. Confirm each resembles its preview.
- [ ] Ask for ORD-103 only. Wait for the phone prompt. Say “one one seven seven”. Confirm get_order_details, Processing and a spoken continuation.
- [ ] In a fresh call give ORD-103 with 9999. Repeat with ORD-104 and 1177. Expect no status or hints.
- [ ] Deny microphone permission and check Events. Restore permission, start, hang up during speech and reconnect. Confirm the mic indicator and old audio stop.
- [ ] Repeat several turns and record latency, any missed speech and quota errors. Check with a real headset before approving Phase 1.

## Free-tier decision

The API listed bidiGenerateContent on all four tested models. Google lists free input and output for the dated 2.5 native audio preview, 3.1 Flash Live Preview and 3.8 Live. No quota error appeared in these successful tests. Billing settings were untouched. Successful calls alone cannot establish the account tier, remaining allowance or sustained free capacity. Google lists free usage for the dated 2.5 native-audio preview. Verify the project tier and current limits in AI Studio before relying on it. Free-tier data may be used for product improvement. Use only synthetic customer information. On 429 or RESOURCE_EXHAUSTED stop testing and check limits before retrying.

Keep 3.1 Flash Live Preview as the measured prototype default. Repeat ten consecutive turns per language with a real headset and compare median, worst, interruption and recognition before proceeding. Require acceptable human conversation, latency, interruption, tone consistency and free quota before committing. If tone or latency fails repeatedly, compare a separate speech recognition, language model and controllable speech synthesis pipeline.

See Google's [Live audio guide](https://ai.google.dev/gemini-api/docs/live-guide), [Live tools](https://ai.google.dev/gemini-api/docs/live-tools), [pricing](https://ai.google.dev/gemini-api/docs/pricing) and [rate limits](https://ai.google.dev/gemini-api/docs/rate-limits).