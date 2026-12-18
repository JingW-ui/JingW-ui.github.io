import os, json, urllib.request, urllib.error, datetime

def gql(q, v=None):
    req = urllib.request.Request("https://api.cloudflare.com/client/v4/graphql",
        data=json.dumps({"query": q, "variables": v or {}}).encode(),
        headers={"Authorization": "Bearer " + os.environ["CF_API_TOKEN"], "Content-Type": "application/json"}, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=40) as r:
            return json.loads(r.read().decode())
    except urllib.error.HTTPError as e:
        return {"http_error": e.code, "body": e.read().decode()[:800]}
    except Exception as e:
        return {"error": str(e)}

zone = os.environ["CF_ZONE_ID"]
now = datetime.datetime.now(datetime.timezone.utc)
fmt = "%Y-%m-%dT%H:%M:%SZ"
s30 = (now - datetime.timedelta(days=30)).strftime(fmt)
s2 = (now - datetime.timedelta(days=2)).strftime(fmt)
e = now.strftime(fmt)
print("RANGE", s30, e)

def show(tag, obj, n=2500):
    print("=== " + tag + " ===")
    print(json.dumps(obj, ensure_ascii=False)[:n])

# 0 settings availability
q0 = 'query($z:String!){viewer{zones(filter:{zoneTag:$z}){settings{httpRequestsAdaptiveGroups{enabled maxDuration notOlderThan} httpRequests1dGroups{enabled maxDuration notOlderThan} httpRequests1hGroups{enabled maxDuration notOlderThan}}}}}'
show("SETTINGS", gql(q0, {"z": zone}))

# 1 adaptive window + sampleInterval
q1 = 'query($z:String!,$s:Time!,$e:Time!){viewer{zones(filter:{zoneTag:$z}){httpRequestsAdaptiveGroups(filter:{datetime_geq:$s,datetime_lt:$e,requestSource:"eyeball",clientRequestHTTPMethodName:"GET",edgeResponseContentTypeName:"html",edgeResponseStatus_in:[200,304]},limit:1){count avg{sampleInterval} sum{visits}}}}}'
show("ADAPTIVE_WINDOW", gql(q1, {"z": zone, "s": s30, "e": e}))

# 2 adaptive daily
q2 = 'query($z:String!,$s:Time!,$e:Time!){viewer{zones(filter:{zoneTag:$z}){httpRequestsAdaptiveGroups(filter:{datetime_geq:$s,datetime_lt:$e,requestSource:"eyeball",clientRequestHTTPMethodName:"GET",edgeResponseContentTypeName:"html",edgeResponseStatus_in:[200,304]},limit:50){dimensions{date} count avg{sampleInterval}}}}}'
show("ADAPTIVE_DAILY", gql(q2, {"z": zone, "s": s30, "e": e}), 3500)

# 3 daily rollups 1dGroups
q3 = 'query($z:String!,$s:Time!,$e:Time!){viewer{zones(filter:{zoneTag:$z}){httpRequests1dGroups(filter:{datetime_geq:$s,datetime_lt:$e},limit:60,orderBy:[date_ASC]){dimensions{date} sum{requests pageViews uniqueVisitors visits}}}}}'
show("ONEDAY_GROUPS", gql(q3, {"z": zone, "s": s30, "e": e}), 5000)

# 4 hourly rollups last 48h
q4 = 'query($z:String!,$s:Time!,$e:Time!){viewer{zones(filter:{zoneTag:$z}){httpRequests1hGroups(filter:{datetime_geq:$s,datetime_lt:$e},limit:100,orderBy:[datetime_ASC]){dimensions{datetime} sum{requests pageViews uniqueVisitors visits}}}}}'
r4 = gql(q4, {"z": zone, "s": s2, "e": e})
show("ONEHOUR_GROUPS", r4, 3000)
