# EAG_V4
EAG_V4 assignment 2===
Result table====
#	Store	Product colour	RAM	Storage	Price (INR)	Likely match
1	Flipkart	Titanium Black	12 GB	256 GB	₹88,919	Yes
2	Flipkart	Titanium Gray	12 GB	256 GB	₹88,699	Yes
3	Flipkart	Titanium Silverblue	12 GB	256 GB	₹89,311	Yes
4	Flipkart	Titanium Whitesilver	12 GB	256 GB	₹90,974	Yes
5	Flipkart	Titanium Gray	12 GB	512 GB	₹1,41,999	Yes
6	Croma	Titanium Silverblue	12 GB	256 GB	₹1,19,999	Yes
7	Croma	Titanium Gray	12 GB	256 GB	₹1,19,999	Yes
8	Croma	Titanium Whitesilver	12 GB	256 GB	₹1,19,999	Yes
9	Croma	Titanium Gray	12 GB	512 GB	₹1,39,999	Yes
10	Croma	Titanium Silverblue	12 GB	512 GB	₹1,39,999	Yes

below is two model comparison table===

Three repeatable tasks: product-title normalization, exact-variant candidate matching, and lowest-price selection with uncertainty. Uses fixed sample data so both models receive identical inputs.

Model	Success	Valid JSON	Avg latency	Est. cost
Gemini 2.5 Flash	100%	100%	1426 ms	$0.002741
Claude Haiku 4.5	100%	100%	4944 ms	$0.007384

Gemini 2.5 Flash task details: Title normalization: success; 1148ms; retries=0 | Exact-variant matching: success; 1495ms; retries=0 | Lowest-price selection: success; 1634ms; retries=0
Claude Haiku 4.5 task details: Title normalization: success; 5815ms; retries=0 | Exact-variant matching: success; 5241ms; retries=0 | Lowest-price selection: success; 3777ms; retries=0
Cost is an estimate in USD using the per-token rates in ai-client.js and provider-reported token usage. Update rates there if provider pricing changes. API keys are stored in chrome.storage.local on this device.
