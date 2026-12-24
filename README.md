# Food Delivery Completion Time Prediction
*Completed in April 2026. Web app redesigned and added to GitHub in December 2026.*

A website that estimates how long a food delivery will take. Put the restaurant and the customer on a map, set the traffic, weather and order details, then press Predict.

The model runs in the browser, so the site needs no server.

## Features

- Pick both locations on a map, in any of 22 Indian cities
- A guided three step form, then a clear answer with pickup and arrival times
- Animated preview of the ride
- Breakdown of what is adding time to this order
- Table of every traffic and weather combination
- Save orders to compare them, or share one as a link
- Works on phones

## Model

XGBoost regressor with 36 engineered features, trained on about 41,000 deliveries from 2022.

| Measure on unseen deliveries | Result |
|---|---|
| Mean absolute error | 3.4 minutes |
| Predictions within 5 minutes | 77% |
| R² | 0.79 |

The notebook holds earlier experiments with a different setup, so its scores differ.

## Limits

Distance is a straight line, not the road route. The data covers trips of 1.5 to 21 km and prep times of 5 to 15 minutes. Traffic and weather are chosen by the user, not read live.

## Project layout

| Path | What it is |
|---|---|
| `web/` | The website |
| `train_model.py` | Cleans the data and trains the model |
| `export_model.py` | Converts the trained model to JavaScript |
| `models/` | Saved model and encoders |
| `Food_Delivery_Dataset.csv` | Training data |

## Run it

Website:

```bash
python -m http.server 8000 --directory web
```

Then open http://localhost:8000.

Retrain the model and update the website:

```bash
pip install -r requirements.txt
python train_model.py
python export_model.py
```
