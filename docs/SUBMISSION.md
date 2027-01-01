# Datastraw submission

## Email draft

To: ozair.shaikh@datastraw.in, aryan.jaiswal@datastraw.in
CC: talent@datastraw.in
Subject: AI Voice Agent Assignment - Rushikesh Shyam Yadav

Hello Datastraw team,

Aria is a multilingual voice support demo for Aura Skincare built with React, Express, WebSockets, Gemini Live, and Neon PostgreSQL. It supports verified order tracking, two-step cancellation, simulated human handoff, and live voice controls. For Section 4, I selected **Option A — Manager dashboard** to track handled calls, resolution share, top reasons, and calls needing follow-up from PostgreSQL without extra AI calls.

- Customer demo: https://aria-ai-lyart.vercel.app
- Manager demo: https://aria-ai-lyart.vercel.app/manager
- Source and setup: https://github.com/rushiyadav9179/Aria-AI
- LinkedIn: https://www.linkedin.com/in/rushikesh-yadav-b7353a24b

For a quick test, track synthetic order ORD-103 with phone suffix 1177. I can share the manager code privately.

Thank you for reviewing the project.

Rushikesh Yadav

## Three-minute demonstration

1. Open the customer portal over HTTPS. Ask about shipping in English, delivery in Hindi and COD in Hinglish. Interrupt a reply. Show the transcript and one measured playback latency.
2. Track ORD-103 with 1177 and ask which products it contains. Switch to cancellation, decline once and show the order is unchanged. Use the isolated test fixture for a second attempt with explicit consent and show the persisted result in a new call.
3. Enter 9999 in a fresh call and check that no details appear. Ask for a human, show the simulated card and end the call.
4. Unlock the manager portal privately. Show the call record, redacted transcript, tool results and date-filtered analytics. Show the six-order reset and its confirmation. Demonstrate reset only on a designated demo dataset.

## Final acceptance checklist

| Requirement                                    | Evidence to collect before submission                                                                                                                                                             |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Public frontend, live API and manager routes   | Record actual URLs. Refresh /manager/history and /manager/analytics. Verify health, WSS, HTTPS microphone permission and a real settings read.                                                    |
| Languages, guardrails and seven brand policies | Run docs/REQUIREMENTS.md policy cases including Hindi, Hinglish, injection and medical advice. Compare exact spoken responses.                                                                    |
| Conversation quality                           | Test Start/End, reconnect, interruption, transcript, silence check-in and polite termination. Record warm speech-end to audible playback measurements against the 2,000 ms target.                |
| Tools and memory                               | Perform the demo conversation above. Confirm ID clarification and cancellation use separate consent. Verify invalid credentials after success, persistent status and handoff history.             |
| Voice controls                                 | Try both previews, speed 0.7×–1.3×, all three tones, language override, response length and manager instructions. Verify live vs next-call behavior and persistence.                              |
| Manager security and records                   | Deny a wrong code, unlock with the private code, inspect redaction and confirm the analytics date filters. Reset the six fixtures with confirmation and verify that history and settings survive. |
| Submission materials                           | Review README, DECISIONS.md and the real measurement notes. Open the supplied frontend, GitHub and LinkedIn links while signed out. Share manager access privately.                               |
