{ pkgs, lib, config, inputs, ... }:

let
  pkgs-unstable = import inputs.nixpkgs-unstable { system = pkgs.stdenv.system; };
in {
    packages = [
        pkgs-unstable.bun
    ];

    languages.rust = {
        enable = true;
        channel = "stable";
    };

    dotenv.enable = true;
}
