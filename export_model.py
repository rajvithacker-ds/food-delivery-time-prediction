"""Turn the trained model into JavaScript that the website can run.

Run after train_model.py:  python export_model.py
"""
import json
import pickle
from pathlib import Path

from train_model import load_and_preprocess

ROOT = Path(__file__).resolve().parent
CITIES = {
    "AGR": "Agra", "ALH": "Prayagraj", "AURG": "Aurangabad", "BANG": "Bengaluru",
    "BHP": "Bhopal", "CHEN": "Chennai", "COIMB": "Coimbatore", "DEH": "Dehradun",
    "GOA": "Goa", "HYD": "Hyderabad", "INDO": "Indore", "JAP": "Jaipur",
    "KNP": "Kanpur", "KOC": "Kochi", "KOL": "Kolkata", "LUDH": "Ludhiana",
    "MUM": "Mumbai", "MYS": "Mysuru", "PUNE": "Pune", "RANCHI": "Ranchi",
    "SUR": "Surat", "VAD": "Vadodara",
}


def load(name):
    with open(ROOT / "models" / name, "rb") as f:
        return pickle.load(f)


def main():
    model, encoders, config = load("model.pkl"), load("encoders.pkl"), load("config.pkl")
    raw = json.loads(model.get_booster().save_raw("json"))["learner"]
    base = float(str(raw["learner_model_param"]["base_score"]).strip("[]"))

    # Per tree: split feature, threshold or leaf value, left, right, side for missing
    trees = [
        [t["split_indices"], t["split_conditions"], t["left_children"],
         t["right_children"], t["default_left"]]
        for t in raw["gradient_booster"]["model"]["trees"]
    ]

    df = load_and_preprocess()
    cities = []
    for code, group in df.groupby("City_code"):
        points = group[["Restaurant_latitude", "Restaurant_longitude"]].round(4)
        top = points.value_counts().head(6).index.tolist()
        cities.append({"code": code, "name": CITIES.get(code, code),
                       "restaurants": [list(p) for p in top]})
    cities.sort(key=lambda c: c["name"])

    data = {
        "base": base,
        "trees": trees,
        "features": config["feature_columns"],
        "classes": {k: [str(v) for v in e.classes_] for k, e in encoders.items()},
        "cityTarget": {str(k): float(v) for k, v in config["city_target_map"].items()},
        "globalMean": float(config["global_mean_target"]),
        "cities": cities,
    }
    out = ROOT / "web" / "model.js"
    out.write_text("window.MODEL=" + json.dumps(data, separators=(",", ":")) + ";\n")
    print(f"Wrote {out} ({out.stat().st_size / 1e6:.1f} MB, {len(trees)} trees)")


if __name__ == "__main__":
    main()
