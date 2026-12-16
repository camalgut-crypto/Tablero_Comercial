"""Cliente mínimo de Supabase (Auth + PostgREST) para el proceso de carga."""
import keyring
import requests

DOMINIO = "@telemercadeo.example"   # mismo dominio interno que App No Formalizado


class Supabase:
    def __init__(self, cfg: dict):
        self.url, self.key = cfg["url"].rstrip("/"), cfg["anon_key"]
        clave = keyring.get_password(cfg["servicio_credenciales"], cfg["usuario"])
        if not clave:
            raise RuntimeError(f"No hay contraseña de '{cfg['usuario']}' en el llavero de Windows "
                               f"('{cfg['servicio_credenciales']}').")
        r = requests.post(f"{self.url}/auth/v1/token?grant_type=password", timeout=30, headers={"apikey": self.key},
                          json={"email": cfg["usuario"] + DOMINIO, "password": clave})
        if r.status_code != 200:
            raise ConnectionError(f"Supabase rechazó el ingreso del usuario de sistema: {r.text[:200]}")
        self.h = {"apikey": self.key, "Authorization": f"Bearer {r.json()['access_token']}",
                  "Content-Type": "application/json"}

    @staticmethod
    def _ok(r):
        if r.status_code >= 300:
            raise RuntimeError(f"Supabase {r.status_code}: {r.text[:300]}")
        return r.json() if r.text else None

    def leer(self, tabla: str, filtro: str = "", cols: str = "*") -> list[dict]:
        return self._ok(requests.get(f"{self.url}/rest/v1/{tabla}?select={cols}{filtro}", headers=self.h, timeout=60))

    def rpc(self, funcion: str, args: dict):
        return self._ok(requests.post(f"{self.url}/rest/v1/rpc/{funcion}", headers=self.h, json=args, timeout=300))
