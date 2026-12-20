import argparse
import asyncio
import os
from pathlib import Path

from google.antigravity import Agent, LocalOpenAIAgentConfig


def parse_args():
    parser = argparse.ArgumentParser(description="Agente Antigravity SDK com Ollama local")
    parser.add_argument("--workspace", type=Path, default=Path(__file__).resolve().parents[2])
    parser.add_argument("--model", default=os.environ.get("DEEPSEEK_MODEL", os.environ.get("OLLAMA_MODEL", "deepseek-r1:8b")))
    parser.add_argument("--base-url", default=os.environ.get("OLLAMA_BASE_URL", "http://127.0.0.1:11434"))
    parser.add_argument("--prompt", help="Executa uma instrução e encerra")
    return parser.parse_args()


async def main():
    args = parse_args()
    workspace = args.workspace.resolve()
    if not workspace.is_dir():
        raise SystemExit("Workspace inexistente: " + str(workspace))
    base_url = args.base_url.rstrip("/")
    if not base_url.endswith("/v1"):
        base_url += "/v1"
    config = LocalOpenAIAgentConfig(
        model=args.model,
        base_url=base_url,
        workspaces=[str(workspace)],
    ).lightweight()
    async with Agent(config) as agent:
        while True:
            if args.prompt is not None:
                prompt = args.prompt
            else:
                try:
                    prompt = (await asyncio.to_thread(input, "Qwen> ")).strip()
                except (EOFError, KeyboardInterrupt):
                    break
                if not prompt:
                    continue
                if prompt in {"/sair", "/exit"}:
                    break
            response = await agent.chat(prompt)
            async for token in response:
                print(token, end="", flush=True)
            print()
            if args.prompt is not None:
                break


if __name__ == "__main__":
    asyncio.run(main())
