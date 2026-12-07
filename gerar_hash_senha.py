from __future__ import annotations

import getpass
import hashlib
import secrets


def main() -> None:
    senha = getpass.getpass("Digite a senha inicial que será usada no painel: ")
    confirmar = getpass.getpass("Confirme a senha: ")
    if not senha:
        raise SystemExit("A senha não pode ficar vazia.")
    if senha != confirmar:
        raise SystemExit("As senhas não conferem.")

    salt = secrets.token_bytes(16)
    rounds = 310_000
    digest = hashlib.pbkdf2_hmac("sha256", senha.encode("utf-8"), salt, rounds)
    valor = f"pbkdf2_sha256${rounds}${salt.hex()}${digest.hex()}"

    print("\nCopie a linha abaixo para o arquivo .env (não para o GitHub):")
    print(f"ORDENS_LOGIN_PASSWORD_HASH={valor}")


if __name__ == "__main__":
    main()
