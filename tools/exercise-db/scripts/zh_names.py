# -*- coding: utf-8 -*-
"""
动作名称 英→中 翻译器(规则版)

为什么单独抽一个模块
  · 早期版本把词表写在 build_data.py 里,靠"逐词替换"出中文名,结果 56% 的名字夹英文
    (如「45° 侧 bend」「交替 heel touchers」),因为词表只覆盖了约 2/3 的词形;
  · 修正版同时做两件事:补全词形,并按中文语序重排——英文名是「器材+体位+动作」,
    中文要「体位+器材+动作」(cable seated row → 坐姿绳索划船,而不是 绳索坐姿划船)。

分类(cls)
  P 体位/朝向  seated/lying/incline…  —— 提到最前
  M 修饰      one arm/reverse grip/subReps… —— 保持原序
  E 器材      barbell/cable/lever…
  A 动作      bench press/curl/raise…
  X 补充      with towel/on bench… —— 进括号,排最后

对外只暴露 translate_name(name) -> str
"""
import re

# (英文, 中文, 分类)
VOCAB = [
    # ---------------------------------------------------------- 器材 E
    ('olympic barbell', '奥林匹克杠铃', 'E'), ('body weight', '自重', 'E'),
    ('bodyweight', '自重', 'E'), ('resistance band', '弹力带', 'E'),
    ('leverage machine', '杠杆器械', 'E'), ('lever', '杠杆器械', 'E'),
    ('smith machine', '史密斯机', 'E'), ('smith', '史密斯', 'E'),
    ('elliptical machine', '椭圆机', 'E'), ('elliptical', '椭圆机', 'E'),
    ('skierg machine', '滑雪测功机', 'E'), ('ski ergometer', '滑雪测功机', 'E'),
    ('stepmill machine', '爬梯机', 'E'), ('stepmill', '爬梯机', 'E'),
    ('stationary bike', '固定单车', 'E'), ('upper body ergometer', '上肢测功仪', 'E'),
    ('trap bar', '六角杠铃', 'E'), ('ez barbell', 'EZ杠铃', 'E'), ('ez bar', 'EZ杠', 'E'),
    ('ez', 'EZ', 'E'), ('sz bar', 'SZ杠', 'E'), ('sz', 'SZ', 'E'),
    ('dumbbell', '哑铃', 'E'), ('barbell', '杠铃', 'E'), ('kettlebell', '壶铃', 'E'),
    ('cable', '绳索', 'E'), ('band', '弹力带', 'E'), ('roller', '泡沫轴', 'E'),
    ('wheel roller', '健腹轮', 'E'), ('wheel', '健腹轮', 'E'), ('ab wheel', '健腹轮', 'E'),
    ('hammer', '锤', 'E'), ('sledge hammer', '大锤', 'E'), ('machine', '器械', 'E'),
    ('assisted', '辅助', 'E'), ('weighted', '负重', 'E'), ('tire', '轮胎', 'E'),
    ('sled', '雪橇', 'E'), ('rope', '绳索', 'E'), ('grip', '握', 'M'), ('gripper', '握力器', 'E'),
    ('gripper', '握力器', 'E'), ('chair', '椅', 'E'), ('captains chair', '船长凳', 'E'),
    ('cambered bar', '弧形杠', 'E'), ('landmine', '地雷管', 'E'), ('ring', '吊环', 'E'),
    ('medicine ball', '药球', 'E'), ('bosu ball', '波速球', 'E'), ('bosu', '波速球', 'E'),
    ('stability ball', '健身球', 'E'), ('exercise ball', '健身球', 'E'),
    ('tennis ball', '网球', 'E'), ('platform', '平台', 'E'), ('board', '板', 'E'),
    ('balance board', '平衡板', 'E'), ('box', '箱', 'E'), ('stepbox', '踏板', 'E'),
    ('staircase', '台阶', 'E'), ('straps', '吊带', 'E'), ('strap', '吊带', 'E'),
    ('cage', '训练架', 'E'), ('trainer', '训练机', 'E'), ('treadmill', '跑步机', 'E'),
    ('cycle', '单车', 'E'), ('bike', '单车', 'E'), ('bar', '杠', 'E'),
    ('cambers', '弧形', 'M'), ('palms', '掌', 'M'), ('parallel bars', '双杠', 'E'),
    ('dip-pull-up cage', '双杠引体架', 'E'), ('stirrups', '马镫', 'E'),
    ('handles', '手柄', 'E'), ('handle', '手柄', 'E'), ('pad', '垫', 'E'),
    ('attachment', '附件', 'E'), ('pulley', '滑轮', 'E'), ('cable machine', '绳索机', 'E'),

    # ---------------------------------------------------------- 体位 P
    ('seated', '坐姿', 'P'), ('sitting', '坐姿', 'P'), ('sitted', '坐姿', 'P'),
    ('standing', '站姿', 'P'), ('lying', '仰卧', 'P'), ('lying down', '仰卧', 'P'),
    ('supine', '仰卧', 'P'), ('prone', '俯卧', 'P'), ('reclining', '仰卧', 'P'),
    ('kneeling', '跪姿', 'P'), ('all fours', '四点跪姿', 'P'), ('hanging', '悬垂', 'P'),
    ('inverted', '倒立', 'P'), ('handstand', '手倒立', 'P'), ('flat', '平板', 'P'),
    ('incline', '上斜', 'P'), ('decline', '下斜', 'P'), ('walking', '行走', 'P'),
    ('astride', '分腿', 'P'), ('side lying', '侧卧', 'P'), ('suspended', '悬吊', 'P'),
    ('elevated', '抬高', 'P'), ('reps', '次数', 'X'),

    # ---------------------------------------------------------- 动作 A(复合)
    ('bench press', '卧推', 'A'), ('deadlift', '硬拉', 'A'),
    ('romanian deadlift', '罗马尼亚硬拉', 'A'), ('stiff leg deadlift', '直腿硬拉', 'A'),
    ('overhead press', '过头推举', 'A'), ('shoulder press', '肩推', 'A'),
    ('military press', '军事推举', 'A'), ('chest press', '胸推', 'A'),
    ('pin presses', '架上推举', 'A'), ('pin press', '架上推举', 'A'),
    ('front squat', '前蹲', 'A'), ('overhead squat', '过头蹲', 'A'),
    ('back squat', '颈后深蹲', 'A'), ('high bar squat', '高杠深蹲', 'A'),
    ('low bar squat', '低杠深蹲', 'A'), ('full squat', '全蹲', 'A'),
    ('leg press', '腿举', 'A'), ('leg extension', '腿屈伸', 'A'),
    ('leg curl', '腿弯举', 'A'), ('calf raise', '提踵', 'A'),
    ('lateral raise', '侧平举', 'A'), ('front raise', '前平举', 'A'),
    ('rear delt raise', '后束平举', 'A'), ('rear deltoid raise', '后束平举', 'A'),
    ('upright row', '直立划船', 'A'), ('bent over row', '俯身划船', 'A'),
    ('bent-over row', '俯身划船', 'A'), ('hammer curl', '锤式弯举', 'A'),
    ('preacher curl', '牧师凳弯举', 'A'), ('concentration curl', '集中弯举', 'A'),
    ('zottman curl', '佐特曼弯举', 'A'), ('spider curl', '蜘蛛式弯举', 'A'),
    ('drag curl', '拖拽弯举', 'A'), ('waiter curl', '侍者弯举', 'A'),
    ('wrist curl', '腕弯举', 'A'), ('finger curls', '手指弯举', 'A'),
    ('finger curl', '手指弯举', 'A'), ('skull crusher', '仰卧臂屈伸', 'A'),
    ('skullcrusher', '仰卧臂屈伸', 'A'), ('skull press', '仰卧臂屈伸', 'A'),
    ('push up', '俯卧撑', 'A'), ('pull up', '引体向上', 'A'),
    ('chin up', '反手引体向上', 'A'), ('muscle up', '双力臂', 'A'),
    ('chest dip', '双杠臂屈伸', 'A'), ('side plank', '侧平板支撑', 'A'),
    ('mountain climber', '登山跑', 'A'), ('leg raise', '举腿', 'A'),
    ('leg raises', '举腿', 'A'), ('sit up', '仰卧起坐', 'A'),
    ('good morning', '早安躬身', 'A'), ('power clean', '高翻', 'A'),
    ('push press', '借力推举', 'A'), ('push jerk', '借力挺举', 'A'),
    ('power snatch', '高抓', 'A'), ('step up', '上台阶', 'A'),
    ('tricep pushdown', '三头下压', 'A'), ('triceps pushdown', '三头下压', 'A'),
    ('rope pushdown', '绳索下压', 'A'), ('lat pulldown', '高位下拉', 'A'),
    ('lat pull-down', '高位下拉', 'A'), ('reverse fly', '反向飞鸟', 'A'),
    ('cable fly', '绳索飞鸟', 'A'), ('incline fly', '上斜飞鸟', 'A'),
    ('decline fly', '下斜飞鸟', 'A'), ('pullover', '直臂上拉', 'A'),
    ('face pull', '面拉', 'A'), ('farmer walk', '农夫行走', 'A'),
    ('farmers walk', '农夫行走', 'A'), ('kettlebell swing', '壶铃摆动', 'A'),
    ('thruster', '推蹲', 'A'), ('burpee', '波比跳', 'A'),
    ('jump squat', '跳跃深蹲', 'A'), ('box jump', '跳箱', 'A'),
    ('hack squat', '哈克深蹲', 'A'), ('bulgarian split squat', '保加利亚分腿蹲', 'A'),
    ('jump lunges', '跳跃箭步蹲', 'A'), ('hip thrust', '髋推', 'A'),
    ('glute bridge', '臀桥', 'A'), ('dead bug', '死虫式', 'A'),
    ('bird dog', '鸟狗式', 'A'), ('fire hydrant', '消防栓式', 'A'),
    ('donkey kick', '驴踢', 'A'), ('jackknife', '折刀式', 'A'),
    ('jack knife', '折刀式', 'A'), ('v up', 'V字卷腹', 'A'),
    ('flutter kick', '交替打腿', 'A'), ('toe touch', '触脚趾', 'A'),
    ('wall sit', '靠墙静蹲', 'A'), ('heel touchers', '触脚跟', 'A'),
    ('side bend', '侧弯', 'A'), ('hyperextension', '山羊挺身', 'A'),
    ('reverse hyperextension', '反向山羊挺身', 'A'), ('reverse hyper', '反向山羊挺身', 'A'),
    ('hip adduction', '髋内收', 'A'), ('hip abduction', '髋外展', 'A'),
    ('pallof press', '帕洛夫推', 'A'), ('front lever', '前水平', 'A'),
    ('back lever', '后水平', 'A'), ('planche', '水平支撑', 'A'),
    ('maltese', '马耳他支撑', 'A'), ('stalder press', '施塔尔德推', 'A'),
    ('skin the cat', '猫挂翻转', 'A'), ('inchworm', '尺蠖式', 'A'),
    ('cossack squat', '哥萨克深蹲', 'A'), ('cossack squats', '哥萨克深蹲', 'A'),
    ('sissy squat', '西西深蹲', 'A'), ('potty squat', '蹲便式深蹲', 'A'),
    ('goblet squat', '高脚杯深蹲', 'A'), ('zercher squat', '泽切尔深蹲', 'A'),
    ('jefferson squat', '杰斐逊深蹲', 'A'), ('frankenstein squat', '弗兰肯斯坦深蹲', 'A'),
    ('curtsey squat', '屈膝礼蹲', 'A'), ('semi squat jump', '半蹲跳', 'A'),
    ('pistol squat', '手枪深蹲', 'A'), ('hack calf raise', '哈克提踵', 'A'),
    ('donkey calf raise', '驴式提踵', 'A'), ('rotary calf', '旋转提踵', 'A'),
    ('rolling squat', '滚动深蹲', 'A'), ('sumo squat', '相扑深蹲', 'A'),
    ('split squat', '分腿蹲', 'A'), ('squat', '深蹲', 'A'),
    ('lunge', '箭步蹲', 'A'), ('press', '推举', 'A'), ('curl', '弯举', 'A'),
    ('fly', '飞鸟', 'A'), ('flyes', '飞鸟', 'A'), ('row', '划船', 'A'),
    ('raise', '平举', 'A'), ('extension', '屈伸', 'A'), ('shrug', '耸肩', 'A'),
    ('crunch', '卷腹', 'A'), ('crunches', '卷腹', 'A'), ('plank', '平板支撑', 'A'),
    ('bridge', '臀桥', 'A'), ('twist', '转体', 'A'), ('twists', '转体', 'A'),
    ('swing', '摆动', 'A'), ('kickback', '后踢', 'A'), ('snatch', '抓举', 'A'),
    ('clean', '翻举', 'A'), ('jerk', '挺举', 'A'), ('pulldown', '下拉', 'A'),
    ('pushdown', '下压', 'A'), ('dip', '臂屈伸', 'A'), ('dips', '臂屈伸', 'A'),
    ('stretch', '拉伸', 'A'), ('pose', '体式', 'A'), ('squeeze', '挤压', 'A'),
    ('hold', '保持', 'A'), ('carry', '提持行走', 'A'), ('climb', '攀爬', 'A'),
    ('crawl', '爬行', 'A'), ('slide', '滑行', 'A'), ('flip', '翻', 'A'),
    ('slam', '砸球', 'A'), ('throw', '抛', 'A'), ('catch', '接球', 'A'),
    ('run', '跑', 'A'), ('sprint', '冲刺', 'A'), ('walk', '行走', 'A'),
    ('march', '踏步', 'A'), ('jump', '跳', 'A'), ('hops', '跳', 'A'),
    ('hop', '跳', 'A'), ('lift', '抬起', 'A'), ('lifting', '抬起', 'A'),
    ('pass', '传递', 'A'), ('tilt', '倾斜', 'A'), ('circles', '绕环', 'A'),
    ('circle', '绕环', 'A'), ('rollerout', '滚轮前推', 'A'), ('rollerout', '滚轮前推', 'A'),
    ('crossover', '交叉', 'A'), ('crossovers', '交叉', 'A'), ('cross over', '交叉', 'A'),
    ('kayak row', '皮划艇划船', 'A'), ('renegade row', '叛徒划船', 'A'),
    ('pendlay row', '潘德利划船', 'A'), ('rack pull', '架上拉', 'A'),
    ('judo flip', '柔道翻', 'A'), ('get up', '起身', 'A'),
    ('windmill', '风车', 'A'), ('saw', '锯式', 'A'), ('wipers', '雨刷式', 'A'),
    ('fallout', '前扑', 'A'), ('thrusts', '髋推', 'A'), ('hip lift', '髋部抬起', 'A'),
    ('gironda sternum chin', '吉隆达触胸引体', 'A'), ('gorilla chin', '大猩猩引体', 'A'),
    ('scapular pull-up', '肩胛引体', 'A'), ('scapula pull up', '肩胛引体', 'A'),
    ('scapula push up', '肩胛俯卧撑', 'A'), ('scapula dips', '肩胛下沉', 'A'),
    ('impossible dips', '极限臂屈伸', 'A'), ('korean dips', '韩式臂屈伸', 'A'),
    ('ring dips', '吊环臂屈伸', 'A'), ('elbow dips', '肘撑臂屈伸', 'A'),
    ('three bench dip', '三凳臂屈伸', 'A'), ('bench dip', '凳上臂屈伸', 'A'),
    ('prisoner half sit-up', '囚徒半程仰卧起坐', 'A'), ('janda sit-up', '扬达仰卧起坐', 'A'),
    ('butt-ups', '抬臀', 'A'), ('butt ups', '抬臀', 'A'), ('body-up', '身体撑起', 'A'),
    ('cocoon', '茧式卷腹', 'A'), ('cocoons', '茧式卷腹', 'A'),
    ('crab twist toe touch', '蟹式转体触脚', 'A'), ('groin crunch', '腹股沟卷腹', 'A'),
    ('frog crunch', '蛙式卷腹', 'A'), ('tuck crunch', '收腹卷腹', 'A'),
    ('negative crunch', '离心卷腹', 'A'), ('oblique crunch', '腹斜肌卷腹', 'A'),
    ('oblique crunches', '腹斜肌卷腹', 'A'), ('standing wheel rollerout', '站姿健腹轮前推', 'A'),
    ('ab rollout', '健腹轮前推', 'A'), ('muscle snatch', '肌肉抓举', 'A'),
    ('ski step', '滑雪踏步', 'A'), ('short stride run', '短步幅跑', 'A'),
    ('monster walk', '怪物走', 'A'), ('bear crawl', '熊爬', 'A'),
    ('quick feet', '快速碎步', 'A'), ('skater hops', '滑冰跳', 'A'),
    ('star jump', '星式跳', 'A'), ('astride jumps', '分腿跳', 'A'),
    ('backward jump', '向后跳', 'A'), ('depth jump', '落地跳', 'A'),
    ('hindu push-up', '印度俯卧撑', 'A'), ('diamond push-up', '钻石俯卧撑', 'A'),
    ('clock push-up', '时钟俯卧撑', 'A'), ('superman push-up', '超人俯卧撑', 'A'),
    ('plus push-up', '加高俯卧撑', 'A'), ('pike push up', '折体俯卧撑', 'A'),
    ('pike-to-cobra push-up', '折体转眼镜蛇俯卧撑', 'A'), ('spider crawl push up', '蜘蛛爬俯卧撑', 'A'),
    ('outside leg kick push-up', '外侧踢腿俯卧撑', 'A'), ('push-up inside leg kick', '内侧踢腿俯卧撑', 'A'),
    ('sphinx', '狮身人面式', 'A'), ('upward facing dog', '上犬式', 'A'),
    ('elevator', '电梯式', 'A'), ('spell caster', '施法者式', 'A'),
    ('flag', '人体旗帜', 'A'), ('london bridge', '伦敦桥', 'A'),
    ('otis up', '奥蒂斯起身', 'A'), ('rocky pull-up', '洛奇引体', 'A'),
    ('landmine 180', '地雷管180', 'A'), ('figure 8', '8字绕环', 'A'),
    ('seesaw press', '跷跷板推举', 'A'), ('bottoms-up', '倒持', 'A'),
    ('bottoms up', '倒持', 'A'), ('turkish get up', '土耳其起身', 'A'),
    ('pirate supper legs', '海盗举腿', 'A'), ('jump rope', '跳绳', 'A'),
    ('battling ropes', '战绳', 'A'), ('sled push', '雪橇推', 'A'),
    ('hip extension', '髋伸展', 'A'), ('back extension', '背伸展', 'A'),
    ('leg extension stretch', '腿部伸展拉伸', 'A'), ('quad stretch', '股四头拉伸', 'A'),
    ('hamstring stretch', '腘绳肌拉伸', 'A'), ('calf stretch', '小腿拉伸', 'A'),
    ('neck stretch', '颈部拉伸', 'A'), ('hip flexor stretch', '髋屈肌拉伸', 'A'),
    ('shoulder stretch', '肩部拉伸', 'A'), ('chest stretch', '胸部拉伸', 'A'),
    ('spine stretch', '脊柱拉伸', 'A'), ('abdominal stretch', '腹部拉伸', 'A'),
    ('groin stretch', '腹股沟拉伸', 'A'), ('piriformis stretch', '梨状肌拉伸', 'A'),
    ('adductor stretch', '内收肌拉伸', 'A'), ('pectoralis major stretch', '胸大肌拉伸', 'A'),
    ('rectus femoris stretch', '股直肌拉伸', 'A'), ('tibialis stretch', '胫骨前肌拉伸', 'A'),
    ('peroneals stretch', '腓骨肌拉伸', 'A'), ('runners stretch', '跑者拉伸', 'A'),
    ('hamstring and calf stretch', '腘绳肌与小腿拉伸', 'A'),
    ('yoga pose', '瑜伽体式', 'A'), ('angle pose', '角式', 'A'),
    ('sequence', '序列', 'A'),

    # ---------------------------------------------------------- 修饰 M
    ('one arm', '单臂', 'M'), ('single arm', '单臂', 'M'), ('two arms', '双臂', 'M'),
    ('double arm', '双臂', 'M'), ('alternating', '交替', 'M'), ('alternate', '交替', 'M'),
    ('reverse grip', '反握', 'M'), ('overhand grip', '正握', 'M'),
    ('underhand grip', '反握', 'M'), ('underhand', '反握', 'M'), ('overhand', '正握', 'M'),
    ('narrow grip', '窄握', 'M'), ('wide grip', '宽握', 'M'), ('close grip', '窄握', 'M'),
    ('medium grip', '中握', 'M'), ('neutral grip', '中立握', 'M'),
    ('mixed grip', '混合握', 'M'), ('parallel grip', '平行握', 'M'),
    ('pronated', '正握', 'M'), ('supinated', '反握', 'M'), ('pronate', '旋前', 'M'),
    ('neutral', '中立', 'M'), ('one leg', '单腿', 'M'), ('single leg', '单腿', 'M'),
    ('two legs', '双腿', 'M'), ('one hand', '单手', 'M'), ('three', '三', 'M'),
    ('one', '单', 'M'), ('two', '双', 'M'), ('single', '单', 'M'), ('double', '双', 'M'),
    ('bent knee', '屈膝', 'M'), ('knees bent', '屈膝', 'M'), ('bent arms', '屈臂', 'M'),
    ('bent arm', '屈臂', 'M'), ('straight arm', '直臂', 'M'), ('straight leg', '直腿', 'M'),
    ('leg straight', '直腿', 'M'), ('straight legs', '直腿', 'M'), ('bent', '屈', 'M'),
    ('straight', '直', 'M'), ('bends', '屈', 'M'), ('overhead', '过头', 'M'),
    ('behind the head', '颈后', 'M'), ('behind head', '颈后', 'M'),
    ('behind neck', '颈后', 'M'), ('behind', '后', 'M'), ('rear', '后', 'M'),
    ('front', '前', 'M'), ('lateral', '侧', 'M'), ('side', '侧', 'M'),
    ('inner', '内侧', 'M'), ('outer', '外侧', 'M'), ('inside', '内侧', 'M'),
    ('outside', '外侧', 'M'), ('upper', '上', 'M'), ('lower', '下', 'M'),
    ('middle', '中', 'M'), ('high', '高', 'M'), ('low', '低', 'M'),
    ('deep', '深', 'M'), ('full', '全', 'M'), ('half', '半', 'M'),
    ('quarter', '四分之一', 'M'), ('semi', '半', 'M'), ('partial', '半程', 'M'),
    ('extended', '伸展', 'M'), ('outstretched', '伸直', 'M'), ('raised', '抬起', 'M'),
    ('twisted', '转体', 'M'), ('twisting', '转体', 'M'), ('rotational', '旋转', 'M'),
    ('rotary', '旋转', 'M'), ('rotation', '旋转', 'M'), ('rotate', '旋转', 'M'),
    ('circular', '环绕', 'M'), ('around', '环绕', 'M'), ('around the world', '环绕一周', 'M'),
    ('diagonal', '对角', 'M'), ('cross', '交叉', 'M'), ('crossed', '交叉', 'M'),
    ('cross body', '对角', 'M'), ('apart', '分开', 'M'), ('together', '并拢', 'M'),
    ('wide', '宽', 'M'), ('narrow', '窄', 'M'), ('closer', '窄距', 'M'),
    ('staggered', '错位', 'M'), ('split', '分腿', 'M'), ('sumo', '相扑', 'M'),
    ('russian', '俄式', 'M'), ('russian twist', '俄式转体', 'A'), ('arnold', '阿诺德', 'M'),
    ('cuban', '古巴式', 'M'), ('zottman', '佐特曼', 'M'), ('french', '法式', 'M'),
    ('scott', '斯科特', 'M'), ('tate', '泰特', 'M'), ('svend', '斯文德', 'M'),
    ('hyght', '海特', 'M'), ('thibaudeau', '蒂博多', 'M'), ('jm', 'JM', 'M'),
    ('otis', '奥蒂斯', 'M'), ('bradford', '布拉德福德', 'M'), ('rocky', '洛奇', 'M'),
    ('janda', '扬达', 'M'), ('spider', '蜘蛛式', 'M'), ('sissy', '西西式', 'M'),
    ('potty', '蹲便式', 'M'), ('goblet', '高脚杯', 'M'), ('zercher', '泽切尔', 'M'),
    ('jefferson', '杰斐逊', 'M'), ('frankenstein', '弗兰肯斯坦', 'M'),
    ('gironda', '吉隆达', 'M'), ('guillotine', '断头台', 'M'), ('korean', '韩式', 'M'),
    ('kipping', '摆荡', 'M'), ('renegade', '叛徒', 'M'), ('turkish', '土耳其', 'M'),
    ('maltese', '马耳他', 'M'), ('straddle', '分腿', 'M'), ('lean', '倾斜', 'M'),
    ('rocking', '摇摆', 'M'), ('stork', '仙鹤式', 'M'), ('glute', '臀', 'M'),
    ('gluteus', '臀肌', 'M'), ('glutes', '臀', 'M'), ('ham', '腘绳', 'M'),
    ('hip', '髋', 'M'), ('quad', '股四头', 'M'), ('quads', '股四头', 'M'),
    ('hamstring', '腘绳肌', 'M'), ('bicep', '二头', 'M'), ('biceps', '二头', 'M'),
    ('tricep', '三头', 'M'), ('triceps', '三头', 'M'), ('calf', '小腿', 'M'),
    ('calves', '小腿', 'M'), ('pec', '胸', 'M'), ('pecs', '胸', 'M'),
    ('deltoid', '三角肌', 'M'), ('delt', '三角肌', 'M'), ('delt.old', '三角肌', 'M'),
    ('forearm', '前臂', 'M'), ('wrist', '腕', 'M'), ('elbow', '肘', 'M'),
    ('knee', '膝', 'M'), ('knees', '膝', 'M'), ('keens', '膝', 'M'), ('leg', '腿', 'M'),
    ('legs', '腿', 'M'), ('arm', '臂', 'M'), ('arms', '臂', 'M'), ('abs', '腹肌', 'M'),
    ('core', '核心', 'M'), ('chest', '胸', 'M'), ('back', '背', 'M'),
    ('shoulder', '肩', 'M'), ('neck', '颈', 'M'), ('head', '头', 'M'),
    ('hip flexor', '髋屈肌', 'M'), ('flexor', '屈肌', 'M'), ('abductor', '外展肌', 'M'),
    ('adductor', '内收肌', 'M'), ('abdominal', '腹部', 'M'), ('scapula', '肩胛', 'M'),
    ('scapular', '肩胛', 'M'), ('sternum', '胸骨', 'M'), ('oblique', '腹斜肌', 'M'),
    ('rectus', '直肌', 'M'), ('femoris', '股', 'M'), ('femoral', '股', 'M'),
    ('pectoralis', '胸', 'M'), ('major', '大', 'M'), ('piriformis', '梨状肌', 'M'),
    ('tibialis', '胫骨前肌', 'M'), ('peroneals', '腓骨肌', 'M'), ('glute-ham', '臀腘', 'M'),
    ('posterior', '后侧', 'M'), ('anterior', '前侧', 'M'), ('horizontal', '水平', 'M'),
    ('vertical', '垂直', 'M'), ('torso', '躯干', 'M'), ('pelvic', '骨盆', 'M'),
    ('spine', '脊柱', 'M'), ('body', '身体', 'M'), ('weight', '负重', 'M'),
    ('floor', '地面', 'X'), ('wall', '靠墙', 'X'), ('ground', '地面', 'X'),
    ('bench', '凳', 'E'), ('box', '箱', 'E'), ('step', '台阶', 'X'),
    ('palm', '掌', 'M'), ('palms', '掌', 'M'), ('hand', '手', 'M'), ('hands', '手', 'M'),
    ('finger', '手指', 'M'), ('toe', '脚趾', 'M'), ('toes', '脚趾', 'M'),
    ('heel', '脚跟', 'M'), ('heels', '脚跟', 'M'), ('ankle', '踝', 'M'),
    ('ankles', '踝', 'M'), ('feet', '脚', 'M'), ('foot', '脚', 'M'),
    ('gripless', '无握', 'M'), ('mixed', '混合', 'M'), ('false', '空握', 'M'),
    ('stability', '稳定', 'M'), ('stabilization', '稳定', 'M'), ('support', '支撑', 'M'),
    ('supported', '支撑', 'M'), ('assisted', '辅助', 'M'), ('self assisted', '自主辅助', 'M'),
    ('self', '自主', 'M'), ('modified', '改良', 'M'), ('basic', '基础', 'M'),
    ('intermediate', '中级', 'M'), ('advanced', '进阶', 'M'), ('beginner', '入门', 'M'),
    ('dynamic', '动态', 'M'), ('isometric', '等长', 'M'), ('explosive', '爆发', 'M'),
    ('plyo', '增强式', 'M'), ('plyometric', '增强式', 'M'), ('concentric', '向心', 'M'),
    ('eccentric', '离心', 'M'), ('negative', '离心', 'M'), ('deficit', '垫高', 'M'),
    ('elevator', '电梯式', 'M'), ('muscle', '肌', 'M'), ('t', 'T', 'M'),
    ('y', 'Y', 'M'), ('v', 'V', 'M'), ('w', 'W', 'M'), ('l', 'L', 'M'),
    ('frog', '蛙式', 'M'), ('pike', '折体', 'M'), ('tuck', '收腹', 'M'),
    ('diamond', '钻石', 'M'), ('clock', '时钟', 'M'), ('star', '星式', 'M'),
    ('superman', '超人', 'M'), ('prisoner', '囚徒', 'M'), ('bear', '熊式', 'M'),
    ('crab', '蟹式', 'M'), ('cocoon', '茧式', 'M'), ('gorilla', '大猩猩', 'M'),
    ('skater', '滑冰', 'M'), ('london', '伦敦', 'M'), ('flag', '旗', 'M'),
    ('can', '满罐', 'M'), ('bowling', '保龄球式', 'M'), ('judo', '柔道', 'M'),
    ('pro', '专业', 'M'), ('twin', '双', 'M'), ('bosu', '波速球', 'M'),
    ('contralateral', '对侧', 'M'), ('minus', '去掉', 'M'), ('uneven', '不平', 'M'),
    ('reverse', '反向', 'M'), ('inverse', '反向', 'M'), ('reversed', '反向', 'M'),
    ('straight-leg', '直腿', 'M'), ('single-leg', '单腿', 'M'), ('cross-leg', '交叉腿', 'M'),
    ('off', '离地', 'X'), ('under', '下方', 'M'), ('over', '上方', 'M'),
    ('above', '上方', 'M'), ('up', '上', 'M'), ('down', '下', 'M'),
    ('left', '左', 'M'), ('right', '右', 'M'), ('both', '双', 'M'),
    ('forward', '前', 'M'), ('backward', '后', 'M'), ('forth', '前后', 'M'),
    ('squatting', '蹲姿', 'M'), ('half knee', '半蹲', 'A'), ('knee', '膝', 'M'),

    # ---------------------------------------------------------- 零星补全
    ('pull', '拉', 'A'), ('push', '推', 'A'), ('pull ups', '引体向上', 'A'),
    ('push ups', '俯卧撑', 'A'), ('sit ups', '仰卧起坐', 'A'),
    ('chin ups', '反手引体向上', 'A'), ('step ups', '上台阶', 'A'),
    ('pullups', '引体向上', 'A'), ('chinups', '反手引体向上', 'A'),
    ('through', '穿过', 'X'), ('stance', '站距', 'M'), ('tap', '轻触', 'A'),
    ('kick', '踢', 'A'), ('archer', '弓箭手', 'M'), ('internal', '内旋', 'M'),
    ('external', '外旋', 'M'), ('drop', '下落', 'A'), ('sit', '坐', 'A'),
    ('stand', '站', 'A'), ('reach', '伸展', 'A'), ('slingers', '吊带', 'M'),
    ('motion', '动作', 'M'), ('fixed', '固定', 'M'), ('pronation', '旋前', 'A'),
    ('supination', '旋后', 'A'), ('world', '世界', 'M'), ('hug', '抱', 'A'),
    ('flexion', '屈曲', 'A'), ('v bar', 'V杠', 'E'), ('lat', '背阔', 'M'),
    ('revers', '反握', 'M'), ('bicycle', '自行车式', 'M'), ('squad', '蹲', 'A'),
    ('flutter', '交替', 'M'), ('hover', '悬停', 'A'), ('balance', '平衡', 'M'),
    ('speed', '速度', 'M'), ('quick', '快速', 'M'), ('slow', '慢速', 'M'),
    ('tempo', '节奏', 'M'), ('strength', '力量', 'M'), ('endurance', '耐力', 'M'),
    ('mobility', '灵活', 'M'), ('against', '靠', 'X'), ('hang', '悬垂', 'P'),
    ('point', '点', 'M'), ('floor', '地面', 'X'), ('deep', '深', 'M'),
    ('strap', '吊带', 'E'), ('sledge', '大锤', 'E'), ('board', '板', 'E'),
    ('clasped', '交叉握', 'M'), ('jack', '折刀', 'M'), ('response', '反应式', 'M'),    ('retractor', '后缩肌', 'M'), ('depresor', '下压肌', 'M'), ('air', '空中', 'M'),
    ('parallel', '平行', 'M'), ('skier', '滑雪式', 'M'), ('ab', '腹', 'M'),
    ('stiff', '直', 'M'), ('butterfly', '蝴蝶式', 'M'), ('concentration', '集中', 'M'),
    ('variation', '变式', 'M'), ('drive', '驱动', 'M'), ('clap', '击掌', 'M'),
    ('iron', '铁', 'M'), ('peacher', '牧师凳', 'M'), ('upright', '直立', 'M'),
    ('waiter', '侍者', 'M'), ('ups', '上举', 'A'), ('legged', '腿', 'M'),
    ('anti', '反', 'M'), ('gravity', '重力', 'M'), ('face', '面部', 'M'),
    ('hack', '哈克', 'M'), ('range', '幅度', 'M'), ('out', '外', 'X'),
    ('touch', '触', 'A'), ('unilateral', '单侧', 'M'), ('multiple', '多次', 'M'),
    ('release', '释放', 'A'), ('towel', '毛巾', 'X'), ('power', '爆发', 'M'),
    ('plus', '加高', 'M'), ('big', '大', 'M'), ('scissor', '剪刀', 'M'),
    ('chin', '下巴', 'M'), ('pistol', '手枪式', 'M'), ('degrees', '°', 'M'),
    ('angled', '斜', 'M'), ('scott press', '斯科特推举', 'A'),
    ('anti gravity press', '反重力推举', 'A'), ('iron cross', '铁十字', 'A'),
    ('butterfly yoga pose', '蝴蝶式瑜伽体式', 'A'), ('peacher hammer curl', '牧师凳锤式弯举', 'A'),
    ('waiter biceps curl', '侍者二头弯举', 'A'), ('skier', '滑雪式', 'A'),
    ('ab rollerout', '健腹轮前推', 'A'), ('arm ups', '手臂上举', 'A'),
    ('swimmer', '游泳者', 'M'), ('round', '圆', 'M'), ('wind sprint', '冲刺跑', 'A'),
    ('wind sprints', '冲刺跑', 'A'), ('sprints', '冲刺', 'A'), ('wind', '跑', 'A'),
    ('greatest', '最全面', 'M'), ('rollerer', '滚轮', 'E'),

    # ---------------------------------------------------------- 短语修正(语序/避免被拆成单字)
    ('back of the head', '颈后', 'M'), ('over head', '过头', 'M'),
    ('over a bench', '凳上', 'X'), ('rear delt', '后束', 'M'),
    ('rear delt row', '后束划船', 'A'), ('clean grip', '翻举握', 'M'),
    ('internal rotation', '内旋', 'A'), ('external rotation', '外旋', 'A'),
    ('bent arm pullover', '屈臂上拉', 'A'), ('bent arms pullover', '屈臂上拉', 'A'),
    ('knee raise', '举膝', 'A'), ('bent over', '俯身', 'M'),
    ('with stability ball', '用健身球', 'X'), ('arm slingers', '手臂吊带', 'M'),
    ('high bar', '高杠', 'M'), ('low bar', '低杠', 'M'),
    ('bench row', '凳上划船', 'A'), ('boat pose', '船式', 'A'),
    ('over bench', '凳上', 'X'), ('over exercise ball', '健身球上', 'X'),
    ('above head', '过头', 'M'), ('above the head', '过头', 'M'),
    ('off ground', '离地', 'X'), ('off dumbbell', '哑铃上', 'X'),
    ('bottoms up', '倒持', 'A'), ('curl up', '卷腹', 'A'),
    ('elbow to knee', '肘膝卷腹', 'A'), ('hands bike', '手摇单车', 'A'),
    ('kicks', '踢', 'A'), ('hammer preacher curl', '牧师凳锤式弯举', 'A'),
    ('hammer preacher', '牧师凳锤式', 'M'),
    ('straight arm pullover', '直臂上拉', 'A'), ('calves calf stretch', '小腿拉伸', 'A'),
    ('calves stretch', '小腿拉伸', 'A'), ('calf muscle stretch', '小腿拉伸', 'A'),
    ('pronate grip', '旋前握', 'M'), ('pronated grip', '正握', 'M'),
    ('with v bar', '用V杠', 'X'), ('with sz bar', '用SZ杠', 'X'),
    ('with ez bar', '用EZ杠', 'X'), ('with band', '用弹力带', 'X'),
    ('with kettlebell', '用壶铃', 'X'), ('with dumbbell', '用哑铃', 'X'),
    ('with barbell', '用杠铃', 'X'), ('with towel', '用毛巾', 'X'),
    ('push up to lower arms', '俯卧撑下放前臂', 'A'),
    ('jump step', '跳跃踏步', 'A'), ('frog stretch', '蛙式拉伸', 'A'),
    ('hip flexor and quad stretch', '髋屈肌与股四头拉伸', 'A'),
    ('hamstring and calf stretch', '腘绳肌与小腿拉伸', 'A'),
    ('mountain climber', '登山跑', 'A'), ('bridge mountain climber', '臀桥登山跑', 'A'),
    ('l sit', 'L坐', 'A'), ('l pull up', 'L引体向上', 'A'),
    ('skin the cat', '猫挂翻转', 'A'), ('t bar row', 'T杠划船', 'A'),
    ('pro lat bar', '专业下拉杆', 'E'), ('lat bar', '下拉杆', 'E'),
    ('dip bar', '双杠', 'E'), ('dip bars', '双杠', 'E'),
    ('rope attachment', '绳索把手', 'E'), ('straight bar', '直杆', 'E'),
    ('v handle', 'V型把手', 'E'), ('v bar', 'V杠', 'E'),
    ('ab sling', '吊带', 'E'), ('ankle strap', '踝带', 'E'),
    ('toe raise', '勾脚背', 'A'), ('tib raise', '胫骨抬举', 'A'),
    ('chest squeeze', '夹胸', 'A'), ('ham raise', '腘绳挺身', 'A'),
    ('glute ham raise', '臀腘挺身', 'A'), ('40 yard sprint', '40码冲刺', 'A'),
    ('greatest stretch', '最全面拉伸', 'A'), ('world greatest stretch', '最全面拉伸', 'A'),
    ('pelvic tilt', '骨盆倾斜', 'A'), ('pelvic tilt into bridge', '骨盆倾斜臀桥', 'A'),
    ('crab twist toe touch', '蟹式转体触脚', 'A'), ('hug keens to chest', '抱膝贴胸', 'A'),
    ('side push neck stretch', '侧推颈拉伸', 'A'), ('neck side stretch', '侧颈拉伸', 'A'),
    ('static back stretch', '静态背部拉伸', 'A'),
    ('twisted leg raise', '转体举腿', 'A'), ('tuck jump', '收腹跳', 'A'),
    ('squat jump', '蹲跳', 'A'), ('half squat', '半蹲', 'A'),
    ('legs up', '举腿', 'A'), ('arms up', '举臂', 'A'),
    ('body saw', '身体锯式', 'A'), ('leg extended stretch', '伸腿拉伸', 'A'),
    ('shoulder flexor depresor retractor', '肩屈肌下压后缩', 'A'),

    # ---------------------------------------------------------- 补充 X(括号类)
    ('v.', '变式', 'X'), ('v', '变式', 'X'),
    ('with towel', '用毛巾', 'X'), ('with rope', '用绳索', 'X'),
    ('with rope attachment', '用绳索把手', 'X'), ('with arm blaster', '用臂托架', 'X'),
    ('with strap', '用吊带', 'X'), ('with straps', '用吊带', 'X'),
    ('with support', '有支撑', 'X'), ('with barbell', '用杠铃', 'X'),
    ('with medicine ball', '用药球', 'X'), ('with resistance band', '用弹力带', 'X'),
    ('with weights', '负重', 'X'), ('on bench', '凳上', 'X'),
    ('over incline bench', '过上斜凳', 'X'), ('on knees', '跪姿', 'X'),
    ('on a knee', '膝上', 'X'), ('on knee', '膝上', 'X'),
    ('on floor', '地面', 'X'), ('on the floor', '地面', 'X'),
    ('on hip', '髋上', 'X'), ('on parallel bars', '双杠上', 'X'),
    ('on box', '箱上', 'X'), ('on a dumbbell', '哑铃上', 'X'),
    ('on a staircase', '台阶上', 'X'), ('on bench leg', '腿搭凳上', 'X'),
    ('between benches', '双凳间', 'X'), ('between knees', '膝间', 'X'),
    ('between ankles', '踝间', 'X'), ('back pov', '背面视角', 'X'),
    ('side pov', '侧面视角', 'X'), ('front pov', '正面视角', 'X'),
    ('pov', '视角', 'X'), ('male', '男', 'X'), ('female', '女', 'X'),
    ('men', '男', 'X'), ('women', '女', 'X'), ('with hands against wall', '手扶墙', 'X'),
    ('against wall', '靠墙', 'X'), ('hands against wall', '手扶墙', 'X'),
    ('full range of motion', '全幅度', 'X'), ('full range', '全幅度', 'X'),
    ('range of motion', '幅度', 'X'), ('hands behind head', '手抱头', 'X'),
    ('hands overhead', '手举过头', 'X'), ('arms overhead', '手臂过头', 'X'),
    ('with leg raised', '单腿抬离', 'X'), ('leg raised', '单腿抬离', 'X'),
    ('on stability ball', '健身球上', 'X'), ('on exercise ball', '健身球上', 'X'),
    ('on bosu ball', '波速球上', 'X'), ('equipment', '器械', 'X'),
    ('tennis ball between ankles', '踝间夹网球', 'X'),
    ('tennis ball between knees', '膝间夹网球', 'X'),
    ('band under both legs', '弹力带踩双腿下', 'X'),
    ('with one leg stabilization', '单腿稳定', 'X'),
    ('on dip-pull-up cage', '双杠引体架上', 'X'), ('on dip cage', '双杠架上', 'X'),
    ('on pull-up cable machine', '绳索引体机上', 'X'), ('bench support', '凳上支撑', 'X'),
    ('with stepbox support', '踏板支撑', 'X'), ('chest pad', '胸垫', 'X'),
    ('cross body', '对角', 'X'), ('straight arm', '直臂', 'X'),
    ('bent knees', '屈膝', 'X'), ('leg straight', '直腿', 'X'),
    ('squat style', '深蹲式', 'X'), ('from the hang position', '悬垂位', 'X'),
    ('from the hang', '悬垂位', 'X'), ('hang position', '悬垂位', 'X'),
    ('across face', '横过面部', 'X'), ('pyramid', '金字塔式', 'X'),
    ('hand grip', '手握', 'X'), ('close-grip', '窄握', 'M'),
    ('on a dumbbell', '哑铃上', 'X'), ('one hand', '单手', 'M'),
]

# 虚词/介词:翻译为空(丢弃)
STOPWORDS = {
    'with', 'the', 'a', 'an', 'and', 'on', 'of', 'to', 'for', 'in', 'from',
    'by', 'at', 'your', 'using', 'use', 'into', 'than', 'is', 'its', 'this',
}

# 允许保留的拉丁缩写(健身房通用,不翻译)
KEEP_LATIN = {'ez', 'sz', 'jm'}

# 人工兜底:规则翻译明显读不通的,整条覆盖
OVERRIDES = {
    'left hook boxing': '左勾拳（拳击）',
    'dumbbell incline breeding': '上斜哑铃飞鸟',
    'run equipment': '跑步（器械）',
    'v up': 'V字卷腹',
    'wild thing': '狂野式',
    'hyght dumbbell fly': '海特哑铃飞鸟',
    'rocking frog stretch': '摇摇蛙式拉伸',
    'suspended abdominal fallout': '悬吊腹部前扑',
    'dumbbell lying femoral': '仰卧哑铃股肌',
    'cable twist up down': '绳索上下转体',
    'iron cross': '铁十字',
    'iron cross stretch': '铁十字拉伸',
    'double under': '双摇跳绳',
    'barbell lying triceps extension skull crusher': '仰卧杠铃三头屈伸',
    'arm slingers hanging bent knee legs': '悬垂手臂吊带屈膝举腿',
    'arm slingers hanging straight legs': '悬垂手臂吊带举腿',
    'assisted prone lying quads stretch': '俯卧辅助股四头拉伸',
    'back and forth step': '前后踏步',
    'back extension on exercise ball': '健身球背伸展',
    'dumbbell over bench neutral wrist curl': '哑铃凳上中立腕弯举',
    'burpee': '波比跳',
    'bear crawl': '熊爬',
    'battling ropes': '战绳',
    'dumbbell bicep curl lunge with bowling motion': '哑铃二头弯举箭步蹲',
    'weighted lunge with swing': '负重箭步蹲摆腿',
    'elbow lift reverse push up': '肘撑反向俯卧撑',
    'side push up': '侧撑俯卧撑',
    'smith narrow row': '史密斯窄握划船',
    'side to side chin': '侧向触下巴引体',
    'walking on incline treadmill': '上斜跑步机行走',
    'box jump down with one leg stabilization': '跳箱下落单腿稳定',
    'chest tap push up': '胸前轻触俯卧撑',
    'cable rope extension incline bench row': '上斜绳索凳上划船',
    'reverse hyper extension': '反向山羊挺身',
    'reverse hyperextension on flat bench': '平板凳反向山羊挺身',
    'lunge with jump': '箭步蹲跳',
    'squat to overhead reach': '深蹲过头伸展',
    'all fours squad stretch': '四点跪姿深蹲拉伸',
    'tire flip': '翻轮胎',
    'run': '跑步',
    'standing calves': '站姿提踵',
    'exercise ball hug': '健身球夹抱',
    'forward jump': '向前跳',
    'shoulder tap': '触肩',
    'snatch pull': '抓举提拉',
    'wheel run': '健腹轮推行',
    'deep push up': '深度俯卧撑',
    'lower back curl': '下背卷起',
    'push to run': '推转跑',
    'quads': '股四头肌',
    'weighted round arm': '负重绕臂',
    'wrist rollerer': '腕部滚轮',
    'spell caster': '施法者式',
    'elevator': '电梯式举腿',
}

_TABLE = None
_SINGLES = {}


def _table():
    """按"词数降序"排,长短语优先匹配"""
    global _TABLE, _SINGLES
    if _TABLE is None:
        seen = {}
        for en, zh, cls in VOCAB:
            key = ' '.join(_TOKEN_RE.findall(en.lower())) if False else re.sub(r'[^a-z0-9°/ ]', ' ', en.lower())
            key = re.sub(r'\s+', ' ', key).strip()
            if key and key not in seen:
                seen[key] = (zh, cls)
        _SINGLES = {k: v[0] for k, v in seen.items() if ' ' not in k}
        _TABLE = sorted(seen.items(), key=lambda kv: kv[0].count(' '), reverse=True)
    return _TABLE


_PENDING: set[str] = set()

_TOKEN_RE = re.compile(r"[0-9]+(?:[/][0-9]+)?°?|[a-z0-9]+")


def _tokenize(text: str) -> list[str]:
    """小写切词:连字符一律当分隔符,但 3/4、45° 这类要整体保留"""
    return _TOKEN_RE.findall(text.lower().replace('–', ' '))


def _units(text: str):
    """把一段英文切成 [(中文, 分类)]"""
    tokens = _tokenize(text)
    low = tokens
    out, i, n = [], 0, len(tokens)
    while i < n:
        hit = False
        for phrase, (zh, cls) in _table():
            pc = phrase.count(' ') + 1
            if i + pc <= n and ' '.join(low[i:i + pc]) == phrase:
                out.append((zh, cls))
                i += pc
                hit = True
                break
        if hit:
            continue
        w = tokens[i]
        key = w.strip('.')
        if key in STOPWORDS or key == '':
            i += 1
            continue
        if re.fullmatch(r'[0-9]+(°)?', key) or re.fullmatch(r'[0-9]+[/][0-9]+', key):
            out.append((key, 'M'))
        elif key in KEEP_LATIN:
            out.append((key.upper(), 'E'))
        elif key in _SINGLES:
            out.append((_SINGLES[key], 'M'))
        elif key.endswith('s') and len(key) > 3 and key[:-1] in _SINGLES:
            out.append((_SINGLES[key[:-1]], 'M'))  # 复数回退
        else:
            _PENDING.add(key)
            out.append((w, 'M'))
        i += 1
    return out


def _join(units) -> str:
    """中日韩字直接相连,挨着数字/拉丁/度的地方留空格"""
    res = ''
    prev = ''
    for zh, _cls in units:
        if not zh or zh == prev:
            continue
        prev = zh
        if not res:
            res = zh
            continue
        prev_ascii = bool(re.search(r'[0-9A-Za-z°]$', res))
        next_ascii = bool(re.match(r'[0-9A-Za-z°]', zh))
        res += (' ' if prev_ascii or next_ascii else '') + zh
    return res


def translate_name(name: str) -> str:
    """英文动作名 → 中文名(不保留任何英文单词,除 EZ/SZ/JM 等通用缩写)"""
    if not name:
        return ''
    src = name.strip()
    # 数据集里的脏字符:row_shoulder 之类
    src = src.replace('_shoulder', '').replace('_', ' ').replace('в°', '°')
    src = re.sub(r'\s+', ' ', src)
    src = re.sub(r'(\d+)\s*(?:degrees|degree|deg)', r'\1°', src)
    key = re.sub(r'[^a-z0-9 ]', ' ', src.lower())
    key = re.sub(r'\s+', ' ', key).strip()
    if key in OVERRIDES:
        return OVERRIDES[key]

    # 先把括号内容摘出来,再识别 v. 2 之类的版本后缀
    parens = re.findall(r'\(([^()]*)\)', src)
    main = re.sub(r'\([^()]*\)', ' ', src).strip()

    version = ''
    m = re.search(r'\s*[-–]?\s*v\.?\s*(\d+)\s*$', main, re.I)
    if m and not main.lower().startswith('v '):
        version = '变式' + m.group(1)
        main = main[:m.start()].strip()

    units = _units(main)
    # 语序:体位词提前,补充语(地板/凳上/视角)收进括号,其余保持原序
    pos = [u for u in units if u[1] == 'P']
    rest = [u for u in units if u[1] != 'P' and u[1] != 'X']
    extra = [u for u in units if u[1] == 'X']
    body = _join(pos + rest)

    tail = []
    for u in extra:
        if u[0]:
            tail.append(u[0])
    for p in parens:
        zh = _join(_units(p))
        if zh:
            tail.append(zh)
    if version:
        tail.append(version)

    result = body + ('（' + '·'.join(tail) + '）' if tail else '')
    # 收尾清理:多余空格、重复标点
    result = re.sub(r'\s+', ' ', result).strip(' ·')
    return result


if __name__ == '__main__':
    import sys
    for line in sys.stdin:
        line = line.strip()
        if line:
            _PENDING.clear()
            print(f'{line}\t{translate_name(line)}\t{"/".join(sorted(_PENDING))}')
