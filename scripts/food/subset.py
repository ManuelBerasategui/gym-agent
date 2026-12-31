# Arma usda.json con los alimentos usados, a partir de una descarga de la API de FoodData Central (all.json).
import json,re,sys
A=json.load(open(sys.argv[1],encoding='utf8')); s=open('scripts/food/foods.mjs',encoding='utf8').read(); out={}
for k in sorted(set(re.findall(r'\b27\d{5}\b',s))):
    x=A[k]; n=x['n']; out[k]={'d':x['d'],'code':x['code'],'per100':[n.get('208',0),n.get('203',0),n.get('205',0),n.get('204',0)],'via':'api'}
# Leídos en nutritionvalue.org, que republica la misma tabla (12 de 12 controles iguales): [gramos, kcal impresas, prot, carbos, grasas, alcohol]
P={'56130000':('Pasta, cooked',140,220,8.06,42.95,1.288,0),'51107010':('Bread, French or Vienna',32,87,3.44,16.60,.774,0),'93401010':('Wine, table, red',30,26,.02,.78,0,3.2),'25230210':('Ham, prepackaged or deli, luncheon meat',28,28,4.68,.08,1.044,0),'21500100':('Beef, ground',20,52,5.11,0,3.364,0),'92302000':('Tea, hot, leaf, black',30,0,0,.09,0,0),'92101000':('Coffee, brewed',30,0,.04,0,.006,0),'11112210':('Milk, low fat (1%)',244,105,8.25,12.64,2.318,0),'54325000':('Crackers, saltine',3,13,.28,2.22,.259,0),'93101000':('Beer',30,13,.14,1.06,0,1.2),'51101000':('Bread, white',24,64,2.26,11.81,.862,0),'58106225':('Pizza, cheese, from restaurant or fast food, medium crust',119,317,13.55,39.66,11.531,0),'53209015':('Cookie, chocolate sandwich',3,14,.16,2.13,.574,0),'BLOOD':('Blood sausage (SR Legacy)',100,379,14.6,1.29,34.5,0)}
for k,(d,g,kc,p,c,f,a) in P.items():
    # Con porciones chicas las kcal impresas vienen muy redondeadas: se calculan con 4-4-9-7.
    e=kc/g*100 if g>=100 else (4*p+4*c+9*f+7*a)/g*100
    out[k]={'d':d,'code':k if k!='BLOOD' else '','per100':[round(e),*(round(v/g*100,2) for v in (p,c,f))],'via':'nutritionvalue.org'}
json.dump(out,open('scripts/food/usda.json','w',encoding='utf8',newline='\n'),ensure_ascii=False,indent=0)
print(len(out))
