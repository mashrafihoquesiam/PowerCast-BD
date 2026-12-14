import unittest

import pandas as pd

from app.models import _make_windows
from app.processing import standardize_columns


class StandardizeColumnsTests(unittest.TestCase):
    def test_combines_separate_date_and_numeric_hour_columns(self):
        source = pd.DataFrame({
            'Date': pd.date_range('2025-01-01', periods=4, freq='D').repeat(24).strftime('%Y-%m-%d'),
            'Hour': [hour for _ in range(4) for hour in range(24)],
            'Demand (MW)': range(96),
        })

        result = standardize_columns(source)

        self.assertEqual(result.datetime.iloc[0], pd.Timestamp('2025-01-01 00:00:00'))
        self.assertEqual(result.datetime.iloc[1], pd.Timestamp('2025-01-01 01:00:00'))
        self.assertEqual(result.datetime.iloc[23], pd.Timestamp('2025-01-01 23:00:00'))
        self.assertEqual(result.datetime.iloc[24], pd.Timestamp('2025-01-02 00:00:00'))
        self.assertEqual(result.demand.iloc[-1], 95)

    def test_combines_separate_date_and_clock_time_columns(self):
        source = pd.DataFrame({
            'Date': pd.date_range('2025-01-01', periods=96, freq='h').strftime('%Y-%m-%d'),
            'Time': pd.date_range('2025-01-01', periods=96, freq='h').strftime('%H:%M'),
            'Load MW': range(96),
        })

        result = standardize_columns(source)

        self.assertEqual(result.datetime.iloc[1], pd.Timestamp('2025-01-01 01:00:00'))
        self.assertEqual(result.datetime.iloc[-1], pd.Timestamp('2025-01-04 23:00:00'))

    def test_timezone_aware_timestamp_is_normalized_to_utc(self):
        source = pd.DataFrame({
            'timestamp': pd.date_range('2025-01-01', periods=96, freq='h', tz='Asia/Dhaka'),
            'load_mw': range(96),
        })

        result = standardize_columns(source)

        self.assertEqual(result.datetime.iloc[0], pd.Timestamp('2024-12-31 18:00:00'))
        self.assertIsNone(result.datetime.dt.tz)

    def test_explicit_timestamp_takes_precedence_over_date_and_time(self):
        source = pd.DataFrame({
            'timestamp': pd.date_range('2025-01-01', periods=96, freq='h'),
            'date': pd.date_range('2020-01-01', periods=96, freq='D').strftime('%Y-%m-%d'),
            'time': [0] * 96,
            'demand': range(96),
        })

        result = standardize_columns(source)

        self.assertEqual(result.datetime.iloc[1], pd.Timestamp('2025-01-01 01:00:00'))

    def test_detects_annotated_date_time_header(self):
        source = pd.DataFrame({
            'Date/Time (BST)': pd.date_range('2025-01-13', periods=96, freq='h').strftime('%d/%m/%Y %H:%M'),
            'Actual Load (MW)': range(96),
        })

        result = standardize_columns(source)

        self.assertEqual(result.datetime.iloc[1], pd.Timestamp('2025-01-13 01:00:00'))
        self.assertEqual(result.datetime.iloc[-1], pd.Timestamp('2025-01-16 23:00:00'))

    def test_infers_timestamp_column_from_values_when_header_is_unusual(self):
        source = pd.DataFrame({
            'Unnamed: 0': pd.date_range('2025-01-01', periods=96, freq='h').astype(str),
            'Actual Generation': range(96),
        })

        result = standardize_columns(source)

        self.assertEqual(result.datetime.iloc[0], pd.Timestamp('2025-01-01 00:00:00'))
        self.assertEqual(result.datetime.iloc[-1], pd.Timestamp('2025-01-04 23:00:00'))

    def test_parses_excel_serial_datetime_column(self):
        dates = pd.date_range('2025-01-01', periods=96, freq='h')
        serials = (dates - pd.Timestamp('1899-12-30')) / pd.Timedelta(days=1)
        source = pd.DataFrame({'Excel serial': serials, 'Demand': range(96)})

        result = standardize_columns(source)

        self.assertEqual(result.datetime.iloc[0], pd.Timestamp('2025-01-01 00:00:00'))
        self.assertEqual(result.datetime.iloc[-1], pd.Timestamp('2025-01-04 23:00:00'))

    def test_combines_annotated_date_and_hour_headers(self):
        dates = pd.date_range('2025-01-01', periods=4, freq='D').repeat(24)
        source = pd.DataFrame({
            'Observation Date (BST)': dates.strftime('%Y-%m-%d'),
            'Hour Ending': [hour for _ in range(4) for hour in range(24)],
            'Actual Demand MW': range(96),
        })

        result = standardize_columns(source)

        self.assertEqual(result.datetime.iloc[1], pd.Timestamp('2025-01-01 01:00:00'))
        self.assertEqual(result.datetime.iloc[24], pd.Timestamp('2025-01-02 00:00:00'))

    def test_reports_detected_headers_when_no_timestamp_can_be_inferred(self):
        source = pd.DataFrame({
            'Actual Demand': range(96),
            'Weather Code': ['cloudy'] * 96,
        })

        with self.assertRaisesRegex(ValueError, 'Detected headers: Actual Demand, Weather Code'):
            standardize_columns(source)

    def test_tft_window_sampling_is_bounded_and_covers_the_series(self):
        x = pd.Series(range(1000), dtype='float32').to_numpy().reshape(-1, 1)
        y = pd.Series(range(1000), dtype='float32').to_numpy()

        windows, targets = _make_windows(x, y, lookback=4, horizon=2, max_windows=10)

        self.assertEqual(len(windows), 10)
        self.assertEqual(len(targets), 10)
        self.assertEqual(windows[0, 0, 0], 0)
        self.assertEqual(windows[-1, -1, 0], 997)
        self.assertEqual(targets[-1, -1], 999)


if __name__ == '__main__':
    unittest.main()
