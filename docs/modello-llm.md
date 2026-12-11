# Modello LLM: estratti della documentazione ufficiale

Modello in uso: **`nvidia/Qwen3.8-27B-NVFP4`** (quantizzazione NVIDIA di `Qwen/Qwen3.8-27B`) servito con vLLM.
Estratti letti il **2026-12-11**. Le citazioni sono testuali, in inglese come negli originali.
A ogni cambio di modello o di versione: rileggere le fonti e aggiornare questo file e il `.env`.

Fonti:

- Scheda Qwen: <https://huggingface.co/Qwen/Qwen3.8-27B> (README, `generation_config.json`)
- Scheda NVIDIA: <https://huggingface.co/nvidia/Qwen3.8-27B-NVFP4> (README, `generation_config.json`)
- Ricetta vLLM: <https://recipes.vllm.ai/Qwen/Qwen3.8-27B>

## Parametri di campionamento

Scheda Qwen, *Best Practices*:

> 1. **Sampling Parameters**: We suggest using the following sets of sampling parameters:
>     - Thinking Mode: `temperature=1.0`, `top_p=0.95`, `top_k=20`, `min_p=0.0`, `presence_penalty=0.0`, `repetition_penalty=1.0`
>     - Instruct (or non-thinking) mode: `temperature=0.7`, `top_p=0.80`, `top_k=20`, `min_p=0.0`, `presence_penalty=1.5`, `repetition_penalty=1.0`
>
>     For supported frameworks, you can adjust the `presence_penalty` parameter between 0 and 2 to reduce endless
>     repetition. However, using a higher value may occasionally result in language mixing and a slight decrease in
>     model performance.

`generation_config.json`, identico nelle due schede: `"do_sample": true, "temperature": 1.0, "top_k": 20, "top_p": 0.95`.
Ricetta vLLM: «generation_config.json ships temperature: 1.0, top_p: 0.95, top_k: 20.»

Scheda NVIDIA, *Evaluation*: «All evaluations used `temperature=1.0`, `top_p=0.95`». La quantizzazione NVFP4 è stata
valutata con questi valori.

Nella scheda di Qwen3-32B (generazione precedente) c'è anche un avviso esplicito: «**DO NOT use greedy decoding**, as it
can lead to performance degradation and endless repetitions.»

**In AttiPA:** `LLM_SAMPLING_THINKING` / `LLM_SAMPLING_INSTRUCT` nel `.env` (JSON, vedi `.env.example`). Senza queste
variabili ogni chiamata va con `temperature 0.1`. Il 2026-12-11, con quel valore e il ragionamento acceso, il modello ha
ripetuto le stesse frasi circa 30 volte in 45.000 caratteri di ragionamento, senza rispondere.

## Ragionamento (thinking)

Scheda Qwen, *API Usage*:

> Qwen3.8 models operate in thinking mode by default, generating thinking content signified by
> `<think>\n...</think>\n\n` before producing the final response.

Senza ragionamento: `"chat_template_kwargs": {"enable_thinking": False}`. È quello che AttiPA manda con
`LLM_THINKING=auto` sui passi semplici.

### Profondità: `reasoning_effort`

Scheda Qwen:

> Qwen3.8 comes with official support for `reasoning_effort`, which can be used to adjust reasoning depth and control cost:
>   - `xhigh` (default): for complex tasks demanding thorough analysis
>   - `medium`: balancing accuracy and speed
>   - `low`: efficient reasoning optimizing for speed and cost

> In multi-turn agentic tasks, lower reasoning effort does not always reduce overall task completion time. Although it
> may produce faster per-turn responses, it can also lead to insufficient analysis, more failures, and repeated retries,
> which may increase total latency and token consumption.

Ricetta vLLM: «The model supports no-think and adaptive thinking through chat_template_kwargs, per request or
server-wide via --default-chat-template-kwargs: … {"reasoning_effort": "low"} — adaptive thinking. xhigh (default),
medium, low.»

**In AttiPA:** non viene inviato, quindi vale `xhigh`. Si potrebbe usare `medium` o `low` per le domande semplici, ma
l'avviso sopra dice che sui compiti a più passi può allungare i tempi. Da misurare sul banco di prova prima di adottarlo.

### Ragionamenti precedenti: `preserve_thinking`

Scheda Qwen:

> By default, Qwen3.8 retains thinking blocks from all historical messages, maintaining a complete reasoning trace
> across the conversation. … If you prefer to retain only the thinking blocks from the latest user message, you can
> disable this behavior by setting `preserve_thinking` to `False`.

**In AttiPA:** la cronologia mandata al modello contiene solo le risposte, non il ragionamento: l'opzione per ora non ha
effetto.

## Lunghezza di contesto e di output

Scheda Qwen: «Context Length: 262,144 natively and extensible up to 1,000,000 tokens.»

*Best Practices*, punto 2:

> Reasoning Content: Set the maximum output length to 262,144 tokens.
> Final Response: Set the maximum output length to 131,072 tokens.

Indicazioni pensate per compiti agentici con contesto da 1M token. AttiPA non imposta `max_tokens`: vale il limite del
server.

## Server vLLM (configurazione a cura di chi gestisce il server)

Scheda NVIDIA, comando di esempio:

```sh
vllm serve nvidia/Qwen3.8-27B-NVFP4 \
    --kv-cache-dtype fp8_e4m3 \
    --max-model-len 262144 \
    --reasoning-parser qwen3 \
    --enable-auto-tool-choice \
    --tool-call-parser qwen3_coder \
    ...
```

Ricetta vLLM:

> --reasoning-parser qwen3 is not optional in practice: the chat template opens every assistant turn with <think>, so
> without it the entire reasoning block lands in message.content and a 2048-token budget can be spent before the
> answer starts.

> 27B-parameter dense hybrid-attention model … a built-in MTP draft head …

> Add --speculative-config '{"method":"mtp","num_speculative_tokens":3}' for MTP.

> Measured single-stream decode: 64 tok/s (2048-token completion, one request, MTP on).

La ricetta riporta 64 tok/s su un altro hardware e un altro backend. Dentro la ricetta ci sono più varianti, e il nome
del metodo cambia con il backend (`mtp` o `qwen3_5_mtp`).

**Da verificare sul server del Comune:** nei giri di AttiPA la generazione va a circa 8–9 token/s. Se la decodifica
speculativa MTP non è attiva, è la prima cosa da provare. La ricetta consiglia di misurare l'accettazione da
`vllm:spec_decode_num_{accepted,draft}_tokens_total` prima di regolare `num_speculative_tokens`.

## Quantizzazione NVFP4

Scheda NVIDIA: «NVFP4 quantization was applied to the MLP layers and language model head (`lm_head`), while FP8
quantization was applied to the self-attention and linear-attention layers.» Hardware supportato: «NVIDIA Blackwell».

Benchmark BF16 contro NVFP4 (stessa scheda): GPQA Diamond 88,92 / 88,01; IFBench 80,07 / 78,93; AA-LCR 72,63 / 73,38.
Perdita piccola.
