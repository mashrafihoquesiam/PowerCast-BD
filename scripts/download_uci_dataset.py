"""Download the public UCI PGCB Hourly Generation Dataset (dataset id 1175).
This is a related public dataset, NOT a verified copy of the exact paper dataset.
Run: pip install ucimlrepo pandas openpyxl && python scripts/download_uci_dataset.py
"""
from pathlib import Path
import pandas as pd
from ucimlrepo import fetch_ucirepo

root = Path(__file__).resolve().parents[1]
out = root / 'data' / 'pgcb_uci_hourly.csv'
out.parent.mkdir(exist_ok=True)
repo = fetch_ucirepo(id=1175)
features = repo.data.features if repo.data.features is not None else pd.DataFrame()
targets = repo.data.targets if repo.data.targets is not None else pd.DataFrame()
df = pd.concat([features.reset_index(drop=True), targets.reset_index(drop=True)], axis=1)
df.to_csv(out, index=False)
print(f'Saved {len(df):,} rows to {out}')
print('Review the column names and select the correct demand target in the app if multiple demand-like columns exist.')
