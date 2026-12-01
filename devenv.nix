{ pkgs, config, ... }:

let
  devenvMcp = {
    command = "devenv";
    args = [ "mcp" ];
    env.DEVENV_ROOT = config.devenv.root;
  };
in
{
  # Vite loads .env itself; devenv does not inject it.
  dotenv.disableHint = true;

  packages = [
    pkgs.git
  ];

  languages.javascript = {
    enable = true;
    # Playwright and electron-builder run on Node (#!/usr/bin/env node);
    # without it they fail, or `bun run` hands them to Bun, which they do not
    # support.
    nodejs.enable = true;
    package = pkgs.nodejs_24;
    lsp.enable = false;
    bun = {
      enable = true;
      install.enable = true;
    };
  };

  # The port is allocated per worktree, so parallel checkouts each run their
  # own dev server. The browser database lives in OPFS, which is scoped
  # to the origin, so every worktree also gets its own data.
  processes.web = {
    ports.http.allocate = 8100;
    cwd = "apps/web";
    env.PORT = toString config.processes.web.ports.http.value;
    exec = "exec bun --bun vite dev";
  };

  # work-on <name> [branch]: create a sibling linday worktree. It uses master
  # when available and falls back to the current commit in a new repository.
  scripts.work-on.exec = ''
    set -euo pipefail
    name="''${1:-}"
    branch="''${2:-}"
    [ -n "$name" ] || { echo "usage: work-on <workspace-name> [branch]" >&2; exit 1; }

    cd "$(git rev-parse --show-toplevel)"
    source_root="$PWD"
    dest="$(dirname "$source_root")/linday-$name"
    [ -e "$dest" ] && { echo "work-on: $dest already exists" >&2; exit 1; }

    if git remote get-url origin > /dev/null 2>&1; then
      git fetch origin --quiet
    fi

    if git show-ref -q --verify refs/heads/master; then
      base=master
    elif git show-ref -q --verify refs/remotes/origin/master; then
      base=origin/master
    else
      base=HEAD
    fi

    if [ -z "$branch" ]; then
      git worktree add -b "$name" "$dest" "$base"
    elif git show-ref -q --verify "refs/remotes/origin/$branch"; then
      git worktree add --track -b "$branch" "$dest" "origin/$branch"
    elif git show-ref -q --verify "refs/heads/$branch"; then
      git worktree add "$dest" "$branch"
    else
      git worktree add -b "$branch" "$dest" "$base"
    fi

    (cd "$dest" && worktree-setup "$source_root")

    echo "work-on: ready -> cd $dest && devenv up -d"
  '';

  # worktree-setup [source]: make a fresh worktree runnable on its own by
  # copying the git-ignored env and *.local files from source (default: the
  # main checkout).
  scripts.worktree-setup.exec = ''
    set -euo pipefail
    dest="$(git rev-parse --show-toplevel)"
    main="$(git worktree list --porcelain | awk '/^worktree / { sub(/^worktree /, ""); print; exit }')"
    src="''${1:-$main}"
    [ "$src" != "$dest" ] || { echo "worktree-setup: source and destination are both $dest" >&2; exit 1; }

    # --directory collapses ignored folders, so node_modules and build output
    # never match: only files living outside them do.
    ignored="$(git -C "$src" ls-files --others --ignored --exclude-standard --directory)"

    { grep -E '(^|/)(\.env[^/]*|[^/]*\.local(\.[^/]*)?)$' <<< "$ignored" || true; } | while IFS= read -r f; do
      if [ ! -e "$dest/$f" ]; then
        mkdir -p "$dest/$(dirname "$f")"
        cp "$src/$f" "$dest/$f"
        echo "worktree-setup: copied $f"
      fi
    done

    echo "worktree-setup: ready -> devenv up -d"
  '';

  # logs [process] [-f]: show one process's stdout and stderr (default: web).
  # `devenv processes logs` cannot follow, so -f tails the log files the
  # native process manager writes.
  scripts.logs.exec = ''
    process="web"
    follow=false
    for arg in "$@"; do
      case "$arg" in
        -f|--follow) follow=true ;;
        *) process="$arg" ;;
      esac
    done

    if [ "$follow" = false ]; then
      exec devenv processes logs "$process"
    fi

    logdir="$DEVENV_RUNTIME/processes/logs"
    if [ ! -e "$logdir/$process.stdout.log" ] && [ ! -e "$logdir/$process.stderr.log" ]; then
      echo "logs: no logs for '$process' in $logdir" >&2
      exit 1
    fi
    exec tail -n 100 -F "$logdir/$process.stdout.log" "$logdir/$process.stderr.log"
  '';

  # The devenv MCP server gives coding agents process status, logs and
  # restarts. devenv writes the (gitignored) .mcp.json for Claude Code and
  # .codex/config.toml for Codex on shell entry.
  claude.code = {
    enable = true;
    mcpServers.devenv = devenvMcp // { type = "stdio"; };
  };
  files.".codex/config.toml".toml.mcp_servers.devenv = devenvMcp;
}
