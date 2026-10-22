"""The console's baseline memory methods, each a pinned submodule under third_party/ run unmodified with MIRA-MEM's
models:

  omni                    Omni-SimpleMem, in the main environment (python -m baselines.omni.build, .web_memory, .web_jobs)
  mma, m2a, visualmem     adapters run in each method's own environment (.venvs/<method>) by web_jobs; web_memory
                          serves their console memories
  model_server            MIRA-MEM's models behind an OpenAI-compatible endpoint, which these methods call
  services, memos_server  the local services they need (the model gateway; MemOS for VisualMem)
"""
