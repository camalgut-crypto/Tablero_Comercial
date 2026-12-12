"""Prueba del motor de cálculo: corre las consultas y deja un Excel de control en pruebas/.

Uso:  python worker/probar_calculos.py [AAAA-MM-DD] [--cache]
  fecha: día de la carga (por omisión hoy). --cache reutiliza la última descarga (pruebas/_cache).
No sube nada a Supabase.
"""
import sys
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from tc import calculos, fuentes  # noqa: E402
from tc.conexion import RAIZ, leer_config  # noqa: E402

args = [a for a in sys.argv[1:] if not a.startswith("--")]
fecha = date.fromisoformat(args[0]) if args else date.today()
cache = RAIZ / "pruebas" / "_cache" if "--cache" in sys.argv else None

cfg = leer_config()
datos = fuentes.leer(cfg["servidor"], fecha, cache)
p = calculos.preparar(datos, fecha, asignaciones={}, correcciones={})
r = calculos.calcular(p)

salida = RAIZ / "pruebas" / f"control_{fecha:%Y-%m-%d}.xlsx"
with __import__("pandas").ExcelWriter(salida) as xw:
    for nombre, df in r.items():
        df.to_excel(xw, sheet_name=nombre, index=False)

print(r["info"].to_string(index=False))
cols = ["equipo", "meta_mes", "real", "creditos", "cumpl_mes", "deberia_llevar", "cumpl_fecha", "brecha_pts", "semaforo"]
print("\n" + r["resumen"][cols].to_string(index=False, float_format=lambda x: f"{x:,.2f}"))
print(f"\nExcel de control: {salida}")
