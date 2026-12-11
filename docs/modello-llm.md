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

Con il ragionamento a `temperature 1.0` il modello FP4 inseriva parole cinesi nelle risposte in italiano (2 risposte su 2
nel banco di prova del 2026-12-11). Con `temperature 0.6` (stessi top_p/top_k) nessuna in 6 risposte, senza perdita di
qualità visibile. `min_p` > 0 non è utilizzabile: vLLM con speculative decoding lo rifiuta («The min_p and logit_bias
sampling parameters are not yet supported with speculative decoding», HTTP 400).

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

**Server del Comune (misurato il 2026-12-11):**
- `GET /version`: vLLM `0.30.1rc1.dev565`; `GET /v1/models`: `nvidia/Qwen3.8-27B-NVFP4`, `max_model_len` 262.144.
- `GET /metrics`: decodifica speculativa attiva. 619.392 token proposti in 77.424 bozze, cioè 8 per bozza; 348.602
  accettati, il 56%.
- Velocità reale, da token e durata salvati nei giri di AttiPA: circa 44 token/s sulle chiamate oltre 200 token
  (mediana 36), compresa la lettura iniziale della richiesta.
- Fino al 2026-12-11 la pagina mostrava circa 8–9 «token/s»: contava i frammenti dello streaming come token, ma con la
  decodifica speculativa ogni frammento ne porta circa 5. Ora stima i token dal rapporto token/caratteri della chiamata
  precedente, e alla prima chiamata del giro mostra i caratteri.

## DGX Spark e NVIDIA Sync: lanciare o cambiare modello

Il server è una NVIDIA DGX Spark gestita con NVIDIA Sync. Fonti, lette il 2026-12-11:
<https://build.nvidia.com/spark/vllm> (con le pagine `intermediate` e `advanced`),
<https://docs.nvidia.com/dgx/dgx-spark/nvidia-sync.html>, e gli script in
<https://github.com/NVIDIA/dgx-spark-playbooks/tree/main/nvidia/playbook-vllm/assets>.

- Sync: «NVIDIA Sync is a utility for Windows, macOS, and Ubuntu that streamlines access to your DGX Spark». Gestisce
  SSH, tunnel e porte. Sync non ha un'app vLLM propria: si aggiunge un'app **Custom → + Add New**, si sceglie un nome,
  Port `8000` e si incolla lo script nel campo **Launch Script**. Chiudendo l'app con la **x** il container si ferma;
  modelli e cache restano sul disco.
- Lo script avvia un container con `vllm serve <id Hugging Face> <flag>`: il modello e i flag sono scritti lì. La cache
  dei modelli è `${HF_HOME:-$HOME/.cache/huggingface}` sull'host. Per un modello nuovo: `hf download <id>` sulla Spark,
  poi uno script copiato con il nuovo id e i flag della sua scheda o ricetta, aggiunto come seconda app. Il playbook
  rimanda alle NVIDIA Local AI Inference Recipes, <https://nvidia.github.io/local-ai-inference-recipes/>, per scegliere
  modello e configurazione.
- L'id servito si legge da `GET /v1/models`: «It can differ from the checkpoint name when the recipe sets
  `--served-model-name`». `LLM_MODEL` di AttiPA deve coincidere.
- Script ufficiali per Qwen3.8-27B NVFP4:

  | | `sync-vllm-spark-64gb-qwen38-27b.sh` | `sync-vllm-spark-128gb-qwen38-27b.sh` |
  |---|---|---|
  | immagine | `vllm/vllm-openai:v0.28.0` | `nvcr.io/nvidia/vllm:26.10.pre1-py3` |
  | decodifica speculativa | `{"method":"dflash","model":"z-lab/Qwen3.8-27B-DFlash2","num_speculative_tokens":8}` | come a sinistra, ma 7 token, `"draft_sample_method":"probabilistic"` |
  | memoria GPU | `--gpu-memory-utilization 0.8` | `0.60`, con `--kernel-config` per NVFP4 |
  | in comune | `--kv-cache-dtype fp8 --max-model-len 262144 --max-num-seqs 8 --async-scheduling --reasoning-parser qwen3 --tool-call-parser qwen3_xml --enable-auto-tool-choice` | |

  Nota: il parser degli strumenti negli script Spark è `qwen3_xml`, quello della scheda NVIDIA è `qwen3_coder`.
- Il server del Comune propone 8 token per bozza, come lo script da 64 GB. Però monta il modello da `/model-cache/hub`,
  diverso dagli script ufficiali: va confermato quale script lancia Sync (`docker ps`, `docker inspect`).
- Parametri di campionamento e `reasoning_effort` restano nella richiesta di AttiPA (sopra). La ricetta vLLM cita anche
  `--default-chat-template-kwargs` per impostarli su tutto il server: non è nel playbook Spark, è da provare prima di
  usarlo.

## Quantizzazione NVFP4

Scheda NVIDIA: «NVFP4 quantization was applied to the MLP layers and language model head (`lm_head`), while FP8
quantization was applied to the self-attention and linear-attention layers.» Hardware supportato: «NVIDIA Blackwell».

Benchmark BF16 contro NVFP4 (stessa scheda): GPQA Diamond 88,92 / 88,01; IFBench 80,07 / 78,93; AA-LCR 72,63 / 73,38.
Perdita piccola.
