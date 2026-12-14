import numpy as np
import pandas as pd
from sklearn.preprocessing import StandardScaler

ALIASES = {
    'datetime': ['datetime','date_time','timestamp','date','time','ds'],
    'demand': ['demand','demand_mw','electricity_demand','load','load_mw','power_demand','target','y'],
    'temperature': ['temperature','temperature_2m','temp','t2m','mean_temperature','temp_mean'],
    'humidity': ['humidity','rhumidity','relative_humidity','rh','rhum'],
    'pressure': ['spressure','surface_pressure','pressure','sp','pressure_kpa']
}

def norm(s):
    return ''.join(c for c in str(s).lower().strip().replace(' ','_') if c.isalnum() or c=='_')

def _parse_datetime_values(values):
    if pd.api.types.is_datetime64_any_dtype(values.dtype):
        return pd.to_datetime(values, errors='coerce', utc=True)
    numeric = pd.to_numeric(values, errors='coerce')
    valid_numeric = numeric.dropna()
    if len(valid_numeric) and len(valid_numeric) == values.notna().sum():
        median = float(valid_numeric.median())
        if valid_numeric.between(10000101, 99991231).all():
            return pd.to_datetime(numeric.astype('Int64').astype(str), format='%Y%m%d', errors='coerce', utc=True)
        if 20000 <= median <= 100000:
            micros = np.rint(numeric * 86400 * 1000000)
            return (pd.Timestamp('1899-12-30', tz='UTC') + pd.to_timedelta(micros, unit='us')).round('us')
        if 946684800 <= median <= 4102444800:
            return pd.to_datetime(numeric, unit='s', errors='coerce', utc=True)
        if 946684800000 <= median <= 4102444800000:
            return pd.to_datetime(numeric, unit='ms', errors='coerce', utc=True)
        return pd.Series(pd.NaT, index=values.index, dtype='datetime64[ns, UTC]')
    text = values.dropna().astype(str)
    dayfirst = False
    if not text.empty:
        first_date = text.iloc[0].split()[0]
        parts = first_date.replace('-', '/').split('/')
        if len(parts) == 3 and parts[0].isdigit() and parts[1].isdigit():
            dayfirst = len(parts[0]) <= 2 and int(parts[0]) > 12
    return pd.to_datetime(values, errors='coerce', dayfirst=dayfirst, utc=True)

def _datetime_header_role(column):
    key = norm(column).strip('_')
    tokens = set(key.split('_'))
    if key in ['ds', 'datetime', 'timestamp'] or 'timestamp' in key or tokens == {'time', 'stamp'}:
        return 'datetime'
    if 'datetime' in key or ('date' in tokens and ('time' in tokens or 'hour' in tokens)):
        return 'datetime'
    if key == 'date':
        return 'date'
    if key in ['time', 'hour', 'hr']:
        return 'time'
    if 'date' in tokens or key.endswith('date'):
        return 'date'
    if 'time' in tokens or 'hour' in tokens or 'hr' in tokens:
        return 'time'
    return None

def standardize_columns(df):
    original = list(df.columns)
    lookup = {norm(c): c for c in df.columns}
    roles = {}
    for column in original:
        role = _datetime_header_role(column)
        if role and role not in roles:
            roles[role] = column
    date_col = roles.get('date')
    time_col = roles.get('time')
    combined_datetime = None
    explicit_datetime_col = next(
        (lookup[name] for name in ['datetime', 'date_time', 'timestamp', 'ds'] if name in lookup),
        None
    )
    if explicit_datetime_col is None:
        explicit_datetime_col = roles.get('datetime')
    if not explicit_datetime_col and date_col and time_col and date_col != time_col:
        date_values = _parse_datetime_values(df[date_col])
        if not date_values.isna().all():
            time_values = df[time_col]
            numeric_time = pd.to_numeric(time_values, errors='coerce')
            if numeric_time.notna().all() and numeric_time.between(0, 24).all():
                combined_datetime = date_values + pd.to_timedelta(numeric_time, unit='h')
            else:
                combined_datetime = _parse_datetime_values(
                    date_values.dt.strftime('%Y-%m-%d') + ' ' + time_values.astype(str).str.strip()
                )
    if explicit_datetime_col is None and combined_datetime is None:
        parseable = []
        for column in original:
            parsed = _parse_datetime_values(df[column])
            nonempty = int(df[column].notna().sum())
            if nonempty:
                ratio = float(parsed.notna().sum()) / nonempty
                if ratio >= 0.8:
                    parseable.append((ratio, column))
        if parseable:
            explicit_datetime_col = max(parseable, key=lambda item: item[0])[1]
    ren = {}
    for canonical, names in ALIASES.items():
        if canonical == 'datetime':
            continue
        for name in names:
            if norm(name) in lookup:
                ren[lookup[norm(name)]] = canonical
                break
    # Fuzzy header support for common research-data labels such as
    # Temperature(2m), Rhumadity(2m), SPressure(kPa), and Demand(MW).
    mapped = set(ren.values())
    for c in original:
        key = norm(c)
        if 'demand' in key or key in ['loadmw', 'electricload']:
            if 'demand' not in mapped: ren[c] = 'demand'; mapped.add('demand')
        elif ('temp' in key or key in ['t2m']) and 'temperature' not in mapped:
            ren[c] = 'temperature'; mapped.add('temperature')
        elif ('humid' in key or 'rhum' in key) and 'humidity' not in mapped:
            ren[c] = 'humidity'; mapped.add('humidity')
        elif 'pressure' in key and 'pressure' not in mapped:
            ren[c] = 'pressure'; mapped.add('pressure')
    df = df.rename(columns=ren)
    if combined_datetime is not None:
        df['datetime'] = combined_datetime
    else:
        datetime_col = explicit_datetime_col or next(
            (lookup[name] for name in ALIASES['datetime'] if name in lookup), None)
        if datetime_col is not None:
            df['datetime'] = _parse_datetime_values(df[datetime_col])
    if 'datetime' not in df.columns:
        columns = ', '.join(str(column) for column in original[:12])
        suffix = '…' if len(original) > 12 else ''
        raise ValueError(
            'Could not identify a timestamp column. Use a date/time column (for example '
            '`datetime`, `timestamp`, `date`, or `Date/Time`) or separate date and hour columns. '
            f'Detected headers: {columns}{suffix}.'
        )
    if 'demand' not in df.columns:
        candidates = [c for c in df.columns if any(x in norm(c) for x in ['demand','load','generation'])]
        if candidates: df = df.rename(columns={candidates[0]:'demand'})
    if 'demand' not in df.columns:
        raise ValueError('Required electricity demand column not found. Rename the target column to demand or load.')
    df['datetime'] = pd.to_datetime(df['datetime'], errors='coerce', utc=True).dt.tz_localize(None)
    df['demand'] = pd.to_numeric(df['demand'].astype(str).str.replace(',','', regex=False), errors='coerce')
    for c in ['temperature','humidity','pressure']:
        if c in df: df[c] = pd.to_numeric(df[c], errors='coerce')
    df = df.dropna(subset=['datetime','demand']).sort_values('datetime').drop_duplicates('datetime', keep='last').reset_index(drop=True)
    if len(df) < 96: raise ValueError('At least 96 valid timestamped demand rows are required for forecasting (48-hour input + 24-hour horizon + test window).')
    return df

def prepare_data(df):
    df = standardize_columns(df.copy())
    numeric = [c for c in df.select_dtypes(include=np.number).columns if c != 'demand'] + ['demand']
    outlier_counts = {}
    for c in numeric:
        df[c] = df[c].astype(float)
        q1, q3 = df[c].quantile(.25), df[c].quantile(.75)
        iqr = q3-q1
        lo, hi = q1-1.5*iqr, q3+1.5*iqr
        mask = (df[c] < lo) | (df[c] > hi)
        outlier_counts[c] = int(mask.sum())
        if mask.any(): df.loc[mask,c] = df[c].mean()
    dt = df['datetime']
    df['hour'] = dt.dt.hour
    df['day_of_week'] = dt.dt.dayofweek
    df['month'] = dt.dt.month
    df['quarter'] = dt.dt.quarter
    df['day_of_month'] = dt.dt.day
    df['day_of_year'] = dt.dt.dayofyear
    df['week_of_year'] = dt.dt.isocalendar().week.astype(int)
    df['year'] = dt.dt.year
    df['lag_4'] = df['demand'].shift(4)
    df['rolling_mean_24'] = df['demand'].shift(1).rolling(24, min_periods=1).mean()
    df['lag_4'] = df['lag_4'].fillna(df['demand'])
    df['rolling_mean_24'] = df['rolling_mean_24'].fillna(df['demand'])
    for c in ['temperature','humidity','pressure']:
        if c not in df: df[c] = 0.0
        df[c] = df[c].interpolate(limit_direction='both').fillna(0)
    return df, outlier_counts

def feature_columns(df):
    return ['temperature','humidity','pressure','hour','day_of_week','month','quarter','day_of_month','day_of_year','week_of_year','year','lag_4','rolling_mean_24']
