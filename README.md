# PowerCast BD — Electricity Demand Forecasting Workspace

A full-stack research prototype inspired by the supplied paper **“Electricity Demand Forecasting Using Temporal Fusion Transformer and Prophet Models: A Comparative Study on Bangladesh Power Grid Data.”** It includes a React dashboard, FastAPI backend, MongoDB persistence, dataset upload/inspection, preprocessing, a compact TFT-style neural forecasting model, Prophet, evaluation metrics and cadence-aware forecasts with a user-selectable horizon.

> **Research integrity note:** The supplied paper describes 78,912 hourly records from 2016–2024 with demand, temperature, humidity and surface pressure, but it does not provide a direct dataset repository/download link. Public Bangladesh grid datasets linked below are related datasets, not confirmed identical copies. The app never labels them as the paper's exact data. The built-in demo is synthetic and clearly labelled.

## Features

- Modern responsive dashboard with demand timeline, KPI cards and dataset library.
- CSV / XLSX / XLS upload (50 MB limit), timestamp and demand-column detection, preview and validation.
- Paper-inspired preprocessing: IQR outlier replacement with column mean, calendar features, 4-hour lag, 24-hour rolling mean and StandardScaler fitted on the training period.
- TFT-style PyTorch model: Variable Selection Network, Gated Residual Network, 2-layer LSTM encoder, multi-head attention and three quantile outputs; default 48-step context, 24-step output, hidden size 64, batch size 32 and 5 epochs.
- Prophet: linear trend, automatic changepoints, frequency-aware daily/weekly/yearly seasonality, available temperature/humidity/pressure regressors and 95% intervals.
- Chronological 90/10 train/test split and MAPE, MSE, RMSE, MAE, R² metrics.
- Forecast comparison, saved run history and MongoDB persistence.
- The forecast defaults to 24 sampling steps, and the Forecast lab lets users choose 1–168 steps. Each result reports actual timestamps and elapsed duration based on that dataset's detected cadence (for example, 12 hours for 12 hourly steps or 12 days for 12 daily steps).

**Implementation note:** The TFT component is a compact PyTorch implementation of the key architectural ideas named in the paper, not the authors' original source code or an exact Darts TFT reproduction. Prophet future weather regressors are held at recent averages because future weather values are not supplied by the app. The UI explains this assumption.

## Quick start (Docker — recommended)

Requirements: Docker Desktop / Docker Engine with Compose.

```bash
docker compose up --build
```

Open:
- Frontend: http://localhost:5173
- Backend API docs: http://localhost:8000/docs
- Health: http://localhost:8000/api/health
- MongoDB: localhost:27017 (database `powercast_bd`)

On first start, go to **Datasets** and either import your CSV/XLSX or load the clearly-labelled synthetic demo. Then open **Forecast Lab** and train TFT, Prophet or both.

Stop services:

```bash
docker compose down
```

Remove the MongoDB data volume too (destructive):

```bash
docker compose down -v
```

## Local development (without Docker)

### One-command local run (macOS/Linux)

After the backend environment and frontend dependencies are installed, start MongoDB, the API and the UI together:

```bash
bash scripts/run_local.sh
```

Open http://localhost:5173. The script reuses a MongoDB already listening on port 27017; otherwise it starts `mongod` and prefers an existing Homebrew MongoDB data directory. Set `MONGO_DBPATH` to use another persistent data directory. Press Ctrl-C to stop the frontend and API; a MongoDB process started by the script is stopped too.

### Backend

Python 3.11 is recommended.

```bash
cd backend
python -m venv .venv
# macOS/Linux
source .venv/bin/activate
# Windows PowerShell: .venv\\Scripts\\Activate.ps1
pip install -r requirements.txt
# Prophet requires a local CmdStan runtime (the Dockerfile installs this automatically).
python -m cmdstanpy.install_cmdstan --version 2.37.0 --cores 2
# Ensure MongoDB is running on localhost:27017
uvicorn app.main:app --reload --port 8000
```

### Frontend

```bash
cd frontend
npm install
# macOS/Linux
VITE_API_URL=http://localhost:8000/api npm run dev
# Windows PowerShell:
# $env:VITE_API_URL='http://localhost:8000/api'; npm run dev
```

## Public dataset sources

1. **UCI PGCB Hourly Generation Dataset (Bangladesh)** — 92,650 instances, 14 features; CC BY 4.0. [UCI Repository](https://archive.ics.uci.edu/dataset/1175/pgcb+hourly+generation+dataset+%28bangladesh%29), DOI: [10.24432/C59P6V](https://doi.org/10.24432/C59P6V). Download with `pip install ucimlrepo pandas` then `python scripts/download_uci_dataset.py`.
2. **Mendeley: Hourly Electricity Generation, Demand, Load Shedding and Fuel Mix (2015–2026)** — [Mendeley Data](https://data.mendeley.com/datasets/vpk8spw2mm/1), DOI: [10.17632/vpk8spw2mm.1](https://doi.org/10.17632/vpk8spw2mm.1). This contains hourly grid fields; check the data dictionary before mapping columns.
3. **Mendeley: Daily Electricity Demand, Generation, Load Shedding and Supply Constraints (2019–2024)** — [Mendeley Data](https://data.mendeley.com/datasets/x7r7wdb39k/1), DOI: [10.17632/x7r7wdb39k.1](https://doi.org/10.17632/x7r7wdb39k.1). Daily frequency, so not equivalent to the paper's hourly series.
4. **Extended daily Bangladesh electricity dataset (2019–2026)** — [Mendeley Data](https://data.mendeley.com/datasets/yp5y4thtfm/1).

The app's auto-mapper recognises common variants of `datetime`, `demand`, `temperature`, `humidity` and `pressure`. Timestamp detection also accepts annotated date/time headers, separate date and hour columns, Excel serial dates, and otherwise-unlabelled columns when their values parse consistently as dates. CSV comma, semicolon, tab and pipe delimiters are detected. If a file's date column cannot be inferred, the upload error lists the headers it found. At least 96 valid timestamped demand records are required by the upload validator; TFT also needs at least 48 context rows plus two forecast horizons for its training and holdout windows. The Forecast Lab caps the selectable horizon to what the selected model and dataset can evaluate, up to 168 steps. Forecast cadence is inferred from the median positive timestamp difference, and timezone-aware timestamps are converted to UTC before model fitting. Separate date and hour/time columns are combined. Explicit units in a target header (such as `demand_mw`) are carried into the dashboard; otherwise the UI uses “demand units” rather than guessing. Prophet enables daily seasonality for sub-daily data, weekly seasonality for series spanning at least two weeks and yearly seasonality for series spanning at least two years. Constant or unavailable weather regressors are omitted.

## API overview

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/health` | API + database status |
| GET | `/api/datasets` | List datasets |
| POST | `/api/datasets/upload` | Upload CSV/XLSX/XLS |
| POST | `/api/datasets/demo` | Create synthetic demo data |
| GET | `/api/datasets/{id}/preview` | Prepared data preview and outlier counts |
| GET | `/api/datasets/{id}/summary` | Dataset statistics |
| POST | `/api/train/{id}/tft?horizon=24` | Train TFT (forecast steps: 1–168; default 24) |
| POST | `/api/train/{id}/prophet?horizon=24` | Train Prophet (forecast steps: 1–168; default 24) |
| POST | `/api/train/{id}/both?horizon=24` | Train both models for the same selected dataset and horizon |
| GET | `/api/runs` | Saved run history |
| GET | `/api/runs/{id}` | Run detail |
| DELETE | `/api/datasets/{id}` | Delete dataset and related runs |

## Paper-to-application mapping

| Paper detail | App implementation |
|---|---|
| Hourly Bangladesh power-grid demand | Upload supported; built-in demo is synthetic |
| Temperature, humidity, surface pressure | Optional detected regressors; absent columns are filled with zero for TFT and Prophet |
| IQR outlier treatment | 1.5 × IQR bounds; outliers replaced with column mean |
| StandardScaler | Scaler fit on training portion |
| Calendar features | Hour, weekday, month, quarter, day/month/year, week/year |
| Lag and rolling stats | 4-hour lag and 24-hour rolling mean |
| TFT | VSN + GRN + LSTM + multi-head attention + quantile output; 48-step context and 24-step horizon |
| Prophet | Linear growth, changepoints, cadence-aware Fourier seasonalities, available weather regressors, 95% interval |
| Metrics | MAPE, MSE, RMSE, MAE, R² |
| Split | Chronological 90/10 default; the paper's exact Jan 2016–Nov 2024 / Dec 2024 split is dataset-date-specific |

## Limitations / things to validate before academic submission

- This is a working research prototype, not a certified grid-operations system.
- Verify uploaded column mappings, units, timezone, sampling frequency and missing values before trusting results.
- The exact original paper dataset is not bundled because its download location was not specified in the paper.
- The paper's published Table III contains placeholders rather than numerical metric values, so the app calculates metrics from the user's actual uploaded data rather than reproducing missing numbers.
- TFT training is CPU/GPU dependent and may take time for long datasets. Docker uses CPU by default.
- Prophet future weather values use the last 24-hour mean as a baseline assumption; for stronger forecasts, supply forecasted weather covariates.
