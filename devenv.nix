{ pkgs, lib, config, inputs, ... }:

let
  pkgs-unstable = import inputs.nixpkgs-unstable { system = pkgs.stdenv.system; };
in {
    packages = [
        pkgs-unstable.bun
    ];

    certificates = [
        "linday.internal"
    ];

    hosts = {
        "linday.internal" = "127.0.0.1";
    };

    services.caddy = {
        enable = true;
        config = ''
            linday.internal {
                tls ${config.env.DEVENV_STATE}/mkcert/linday.internal.pem ${config.env.DEVENV_STATE}/mkcert/linday.internal-key.pem

                reverse_proxy localhost:8100
            }
        '';
    };

    processes.web = {
        exec = "cd apps/web && exec bun --bun vite dev --host 0.0.0.0 --port 8100";
        process-compose = {
            environment = [
                "NODE_ENV=development"
            ];
            shutdown = {
                signal = 2;
                timeout_seconds = 5;
            };
        };
    };

    languages.rust = {
        enable = true;
        channel = "stable";
    };

    dotenv.enable = true;
}
