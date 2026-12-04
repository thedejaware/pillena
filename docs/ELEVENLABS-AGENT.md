# ElevenLabs agent setup (for the owner)

Pillena calls the person with an ElevenLabs AI agent. The agent asks one question. The answer comes back to Pillena by webhook.

Menu names can change a little. If a button is not where this guide says, look nearby.

## What you need first

- An ElevenLabs account with API access.
- A Twilio account with one voice-capable phone number.
- Your Pillena public URL: `https://pillena.com`. This is `PUBLIC_BASE_URL`, so the webhook URL is `https://pillena.com/elevenlabs/webhook`.

## 1. Create the agent

1. Open ElevenLabs, go to **Agents**, click **Create agent**. Choose a blank agent.
2. Name it `Pillena`.
3. Language: English.
4. Copy the **Agent ID** from the agent page. This goes into `ELEVENLABS_AGENT_ID`.

### System prompt

Paste this:

```
You are Pillena, a short and friendly phone assistant.
You are calling {{person_name}} to check one thing only:
did they take their {{medicines}} due at {{due_time}}?

Rules:
- Keep the call under 60 seconds.
- Use short, simple English.
- Ask only whether {{person_name}} took {{medicines}}. Do not ask anything else.
- Never give medical advice. Never talk about doses, side effects or drug names.
- If the person says yes, say thank you and end the call.
- If the person says no, say "Please take it when you can. Goodbye." and end the call.
- If the answer is not clear, say you could not understand, say goodbye politely and end the call.
- If someone else answers, say you will call back later and end the call.
```

### First message

```
Hi {{person_name}}, it's Pillena. Did you take your {{medicines}}?
```

## 2. Dynamic variables

Pillena sends these three values on every call. The names must match exactly.

| Name | Example |
| --- | --- |
| `person_name` | Ayla |
| `medicines` | morning pill and vitamin |
| `due_time` | 12:00 |

In the agent, use them as `{{person_name}}`, `{{medicines}}` and `{{due_time}}`. If the dashboard asks for placeholder test values, type the examples above.

## 3. Data collection field

This is how Pillena learns the answer.

1. In the agent, open the **Analysis** tab.
2. Under **Data collection**, click **Add item**.
3. Identifier: `medicine_taken` (exactly this).
4. Data type: **String**.
5. Description:

```
Did the person say they took their medicine? Answer "yes" if they clearly said they took it.
Answer "no" if they said they did not take it. Answer "unclear" if the answer was not clear,
or nobody answered, or the person was not available.
```

Pillena only treats `yes` as taken. Anything else keeps the reminder open.

## 4. Post-call webhook

1. Open the ElevenLabs Agents **Settings** page (workspace settings).
2. Find **Post-call webhooks**. Create a new webhook.
3. URL: `<PUBLIC_BASE_URL>/elevenlabs/webhook`
4. Authentication: **HMAC**.
5. Save. ElevenLabs shows a **secret** one time. Copy it now.
6. Put the secret into the Pillena variable `ELEVENLABS_WEBHOOK_SECRET`. Never paste it in chat or in code.
7. Turn on the event types **Transcription** and **Call initiation failure**. Audio is not needed. Turn it off.
8. Make sure the agent uses this webhook (agent **Settings**, **Post-call webhooks**).

Pillena answers `200` quickly. It reads only the call length and the `medicine_taken` answer. It does not save the transcript.

## 5. Import your Twilio number

1. In ElevenLabs Agents, open **Phone numbers**, click **Import number**, choose **Twilio**.
2. Enter a label, your phone number, the Twilio **Account SID** and **Auth Token**.
3. Save. ElevenLabs sets up the Twilio side by itself.
4. Copy the **Phone number ID** (it looks like `phnum_...`). This goes into `ELEVENLABS_PHONE_NUMBER_ID`.
5. Assign the `Pillena` agent to this number if the dashboard asks.

Note: calls to some countries need permission in Twilio (Voice, Geo permissions). Turn on the country of the person you call.

## 6. Voice ID

Reminders are Telegram **text** messages (since 2026-12-05), so text-to-speech is not used. `ELEVENLABS_VOICE_ID` is still read at start; set it to the agent's voice ID. (On the free plan, ElevenLabs refuses library voices through the API, which is why voice notes were dropped.)

## 7. API key

1. Open **Developers**, **API keys**, create a key.
2. Give it access to text-to-speech and Agents (conversational AI).
3. Put it into `ELEVENLABS_API_KEY`.

## Variables summary

| Pillena variable | Where it comes from |
| --- | --- |
| `ELEVENLABS_API_KEY` | Step 7 |
| `ELEVENLABS_AGENT_ID` | Step 1 |
| `ELEVENLABS_PHONE_NUMBER_ID` | Step 5 |
| `ELEVENLABS_VOICE_ID` | Step 6 |
| `ELEVENLABS_WEBHOOK_SECRET` | Step 4 |

## Test it

1. Set the variables and deploy.
2. Create a test reminder for your own phone number and let the ladder reach the call step.
3. Answer "yes". The dose should turn to taken within a minute, with "via call".
4. Call again and say nothing. The dose must stay open.
