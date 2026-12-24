import os
import pickle
import numpy as np
import pandas as pd
from sklearn.model_selection import train_test_split, cross_val_score
from sklearn.preprocessing import LabelEncoder
from sklearn.metrics import r2_score, mean_absolute_error, mean_squared_error
from xgboost import XGBRegressor
from geopy.distance import geodesic

# Paths
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DATA_PATH = os.path.join(BASE_DIR, "Food_Delivery_Dataset.csv")
MODELS_DIR = os.path.join(BASE_DIR, "models")

os.makedirs(MODELS_DIR, exist_ok=True)


def load_and_preprocess():
    """Load dataset and apply full preprocessing pipeline."""
    df = pd.read_csv(DATA_PATH)

    # Rename
    df.rename(columns={'Weatherconditions': 'Weather_Conditions'}, inplace=True)

    # Clean Time_taken
    df['Time_taken(min)'] = df['Time_taken(min)'].astype(str).str.split().str[-1]
    df['Time_taken(min)'] = pd.to_numeric(df['Time_taken(min)'], errors='coerce')

    # Clean Weather
    df['Weather_Conditions'] = df['Weather_Conditions'].astype(str).str.split().str[-1]

    # City code from Delivery_person_ID
    df['City_code'] = df['Delivery_person_ID'].astype(str).str.split("RES").str[0]

    # Drop ID columns
    df.drop(columns=['ID', 'Delivery_person_ID'], inplace=True)

    # Convert types
    df['Order_Date'] = pd.to_datetime(df['Order_Date'], format='%d-%m-%Y')
    df['multiple_deliveries'] = pd.to_numeric(df['multiple_deliveries'], errors='coerce')
    df['Delivery_person_Age'] = pd.to_numeric(df['Delivery_person_Age'], errors='coerce')
    df['Delivery_person_Ratings'] = pd.to_numeric(df['Delivery_person_Ratings'], errors='coerce')
    df.drop(columns=['Delivery_person_Ratings'], inplace=True)  # Removed: synthetic artifact in dataset

    # Strip whitespace from categorical columns
    for col in ['Weather_Conditions', 'Road_traffic_density', 'Festival', 'City', 'City_code',
                'Type_of_order', 'Type_of_vehicle']:
        if col in df.columns and df[col].dtype == 'object':
            df[col] = df[col].astype(str).str.strip()

    # --- FIX 1: Remove corrupt coordinates ---
    # Drop rows where restaurant or delivery coords are at (0,0) — missing values disguised as zeros
    coord_cols = ['Restaurant_latitude', 'Restaurant_longitude',
                  'Delivery_location_latitude', 'Delivery_location_longitude']
    before = len(df)
    df = df[~((df['Restaurant_latitude'] == 0) & (df['Restaurant_longitude'] == 0))]
    df = df[~((df['Delivery_location_latitude'] == 0) & (df['Delivery_location_longitude'] == 0))]
    # Drop rows with negative coordinates (impossible for India — data entry errors)
    for col in coord_cols:
        df = df[df[col] >= 0]
    print(f"  Removed {before - len(df)} rows with corrupt coordinates")

    # Impute missing values
    df['Delivery_person_Age'] = df['Delivery_person_Age'].fillna(df['Delivery_person_Age'].median())
    df['Weather_Conditions'] = df['Weather_Conditions'].fillna(df['Weather_Conditions'].mode()[0])
    df['Road_traffic_density'] = df['Road_traffic_density'].fillna(df['Road_traffic_density'].mode()[0])
    df['multiple_deliveries'] = df['multiple_deliveries'].fillna(df['multiple_deliveries'].median())
    df['Festival'] = df['Festival'].fillna('No')
    df['City'] = df['City'].fillna(df['City'].mode()[0])
    df['City_code'] = df['City_code'].fillna(df['City_code'].mode()[0])

    # Replace leftover 'nan' strings in Weather
    df['Weather_Conditions'] = df['Weather_Conditions'].replace('nan', df['Weather_Conditions'].mode()[0])

    # Drop rows with missing target
    df = df.dropna(subset=['Time_taken(min)'])

    # Extract date features
    df["day"] = df.Order_Date.dt.day
    df["month"] = df.Order_Date.dt.month
    df["quarter"] = df.Order_Date.dt.quarter
    df["year"] = df.Order_Date.dt.year
    df['day_of_week'] = df.Order_Date.dt.day_of_week.astype(int)
    df["is_month_start"] = df.Order_Date.dt.is_month_start.astype(int)
    df["is_month_end"] = df.Order_Date.dt.is_month_end.astype(int)
    df["is_year_start"] = df.Order_Date.dt.is_year_start.astype(int)
    df["is_year_end"] = df.Order_Date.dt.is_year_end.astype(int)
    df['is_weekend'] = np.where(df['day_of_week'].isin([5, 6]), 1, 0)

    # Time difference — extract order_hour BEFORE dropping time columns
    df['Time_Orderd'] = pd.to_timedelta(df['Time_Orderd'], errors='coerce')
    df['Time_Order_picked'] = pd.to_timedelta(df['Time_Order_picked'], errors='coerce')
    day_adjustment = (df['Time_Order_picked'] < df['Time_Orderd']).astype(int)
    df['order_hour'] = df['Time_Orderd'].dt.components['hours']
    df['Time_Ordered_formatted'] = df['Order_Date'] + df['Time_Orderd']
    df['Time_Order_picked_formatted'] = (
        df['Order_Date'] + pd.to_timedelta(day_adjustment, unit='D') + df['Time_Order_picked']
    )
    df['order_prepare_time'] = (
        df['Time_Order_picked_formatted'] - df['Time_Ordered_formatted']
    ).dt.total_seconds() / 60

    median_prep = df['order_prepare_time'].median()
    df['order_prepare_time'] = df['order_prepare_time'].fillna(median_prep)

    # --- FIX 2: Drop rows with invalid prepare time (<=0 means bad data) ---
    before = len(df)
    df = df[df['order_prepare_time'] > 0]
    print(f"  Removed {before - len(df)} rows with non-positive order_prepare_time")

    # --- FIX 3: Rush hour and shift computed BEFORE dropping order_hour ---
    df["is_rush_hour"] = df["order_hour"].isin([12, 13, 18, 19, 20, 21, 22, 23, 0]).astype(int)
    df["order_shift"] = np.where(
        df["order_hour"] < 12, "Morning",
        np.where(df["order_hour"] < 18, "Afternoon", "Evening")
    )

    df.drop(['Time_Orderd', 'Time_Order_picked', 'Time_Ordered_formatted',
             'Time_Order_picked_formatted', 'Order_Date', 'order_hour'], axis=1, inplace=True)

    # Distance - geodesic
    df['distance'] = [
        geodesic(
            (row['Restaurant_latitude'], row['Restaurant_longitude']),
            (row['Delivery_location_latitude'], row['Delivery_location_longitude'])
        ).kilometers
        for _, row in df.iterrows()
    ]
    df['distance'] = df['distance'].round(2)

    # --- FEATURE ENGINEERING ---
    # Log-transform skewed continuous features
    df['log_distance'] = np.log1p(df['distance'])
    df['log_prepare_time'] = np.log1p(df['order_prepare_time'])

    # Interaction: multiple deliveries × traffic severity
    traffic_severity = {'Low': 1, 'Medium': 2, 'High': 3, 'Jam': 4}
    df['traffic_severity'] = df['Road_traffic_density'].map(traffic_severity).fillna(2)
    df['deliveries_x_traffic'] = df['multiple_deliveries'].fillna(1) * df['traffic_severity']

    # Interaction: distance × traffic
    df['distance_x_traffic'] = df['distance'] * df['traffic_severity']

    # Bad vehicle flag (condition 0 = broken/poor)
    df['is_bad_vehicle'] = (df['Vehicle_condition'] == 0).astype(int)

    # High load flag (3+ deliveries)
    df['is_high_load'] = (df['multiple_deliveries'] >= 3).astype(int)

    # --- FIX 4: Remove target outliers using IQR ---
    before = len(df)
    Q1 = df['Time_taken(min)'].quantile(0.25)
    Q3 = df['Time_taken(min)'].quantile(0.75)
    IQR = Q3 - Q1
    df = df[(df['Time_taken(min)'] >= Q1 - 1.5 * IQR) & (df['Time_taken(min)'] <= Q3 + 1.5 * IQR)]
    print(f"  Removed {before - len(df)} target outliers via IQR")
    print(f"  Final dataset size: {len(df)} rows")

    return df


def label_encode(df, encoders=None, fit=True):
    """Encode categorical columns. Returns (encoded_df, encoders_dict)."""
    categorical_cols = df.select_dtypes(include='object').columns.tolist()
    if fit:
        encoders = {}
        for col in categorical_cols:
            le = LabelEncoder()
            df[col] = le.fit_transform(df[col].astype(str))
            encoders[col] = le
        return df, encoders
    else:
        for col in categorical_cols:
            if col in encoders:
                le = encoders[col]
                vals = df[col].astype(str)
                unseen = ~vals.isin(le.classes_)
                if unseen.any():
                    df.loc[unseen, col] = le.classes_[0]
                df[col] = le.transform(df[col].astype(str))
        return df


def main():
    print("Loading and preprocessing data...")
    df = load_and_preprocess()

    # Save default values before encoding (for deployment)
    defaults = {
        'Vehicle_condition': 1,
        'Type_of_order': str(df['Type_of_order'].mode().iloc[0]) if 'Type_of_order' in df.columns else 'Snack',
        'Type_of_vehicle': str(df['Type_of_vehicle'].mode().iloc[0]) if 'Type_of_vehicle' in df.columns else 'motorcycle',
        'City_code': str(df['City_code'].mode().iloc[0]) if 'City_code' in df.columns else 'BANG',
    }
    order_prepare_time_median = float(df['order_prepare_time'].median())

    # Label encode
    df, encoders = label_encode(df, fit=True)

    X = df.drop('Time_taken(min)', axis=1)
    Y = df['Time_taken(min)']

    # Target encode City_code (high-cardinality — mean target per city)
    global_mean = Y.mean()
    city_target_map = {}
    if 'City_code' in X.columns:
        city_target_map = X.join(Y).groupby('City_code')['Time_taken(min)'].mean().to_dict()
        X['City_code_target'] = X['City_code'].map(city_target_map).fillna(global_mean)

    X_train, X_test, Y_train, Y_test = train_test_split(X, Y, test_size=0.2, random_state=42)

    # --- FIX 5: Proper XGBoost config with regularization and random_state ---
    # No StandardScaler — XGBoost is tree-based and scale-invariant
    model = XGBRegressor(
        n_estimators=500,
        max_depth=7,
        learning_rate=0.03,
        subsample=0.8,
        colsample_bytree=0.7,
        min_child_weight=5,
        reg_alpha=0.1,
        reg_lambda=1.5,
        gamma=0.1,
        random_state=42,
        n_jobs=-1,
    )

    # --- FIX 6: 5-fold cross-validation for reliable performance estimate ---
    print("\nRunning 5-fold cross-validation...")
    cv_scores = cross_val_score(model, X, Y, cv=5, scoring='r2', n_jobs=-1)
    print(f"  CV R² scores: {[round(s, 4) for s in cv_scores]}")
    print(f"  CV R² mean: {cv_scores.mean():.4f} (+/- {cv_scores.std():.4f})")

    # Train final model on full train split
    model.fit(X_train, Y_train)
    y_pred = model.predict(X_test)

    # --- FIX 7: Full evaluation metrics ---
    r2  = r2_score(Y_test, y_pred)
    mae = mean_absolute_error(Y_test, y_pred)
    rmse = np.sqrt(mean_squared_error(Y_test, y_pred))
    mape = np.mean(np.abs((Y_test - y_pred) / Y_test.replace(0, np.nan))) * 100

    print(f"\nTest Set Performance:")
    print(f"  R²   : {r2:.4f}")
    print(f"  MAE  : {mae:.4f} min")
    print(f"  RMSE : {rmse:.4f} min")
    print(f"  MAPE : {mape:.2f}%")

    # Feature importance (top 10)
    importance = pd.Series(model.feature_importances_, index=X.columns)
    print(f"\nTop 10 Feature Importances:")
    print(importance.nlargest(10).round(4).to_string())

    # Save artifacts — no scaler saved (not needed for XGBoost)
    config = {
        'feature_columns': X.columns.tolist(),
        'defaults': defaults,
        'order_prepare_time_median': order_prepare_time_median,
        'city_target_map': city_target_map,
        'global_mean_target': float(global_mean),
    }

    with open(os.path.join(MODELS_DIR, 'model.pkl'), 'wb') as f:
        pickle.dump(model, f)
    with open(os.path.join(MODELS_DIR, 'encoders.pkl'), 'wb') as f:
        pickle.dump(encoders, f)
    with open(os.path.join(MODELS_DIR, 'config.pkl'), 'wb') as f:
        pickle.dump(config, f)

    # Keep scaler.pkl as a passthrough so old code referencing it doesn't break
    import pickle as _pkl
    with open(os.path.join(MODELS_DIR, 'scaler.pkl'), 'wb') as f:
        _pkl.dump(None, f)

    print(f"\nSaved model artifacts to {MODELS_DIR}")
    print("Files: model.pkl, scaler.pkl (passthrough), encoders.pkl, config.pkl")


if __name__ == "__main__":
    main()
