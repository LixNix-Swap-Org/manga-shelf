// Names of the Pokémon by National Dex number (1 to 1025), German and Japanese: a Japanese card shows the German name next to
// its own, and the online search finds the Japanese cards of a German name. Source: PokéAPI (pokemon_species_names.csv).
// i18n-ignore: proper names
const DE = (
    'Bisasam|Bisaknosp|Bisaflor|Glumanda|Glutexo|Glurak|Schiggy|Schillok|Turtok|Raupy|Safcon|Smettbo|Hornliu|Kokuna|Bibor|Taubsi|Tauboga|Tauboss|Rattfratz|' +
    'Rattikarl|Habitak|Ibitak|Rettan|Arbok|Pikachu|Raichu|Sandan|Sandamer|Nidoran♀|Nidorina|Nidoqueen|Nidoran♂|Nidorino|Nidoking|Piepi|Pixi|Vulpix|Vulnona|' +
    'Pummeluff|Knuddeluff|Zubat|Golbat|Myrapla|Duflor|Giflor|Paras|Parasek|Bluzuk|Omot|Digda|Digdri|Mauzi|Snobilikat|Enton|Entoron|Menki|Rasaff|Fukano|' +
    'Arkani|Quapsel|Quaputzi|Quappo|Abra|Kadabra|Simsala|Machollo|Maschock|Machomei|Knofensa|Ultrigaria|Sarzenia|Tentacha|Tentoxa|Kleinstein|Georok|Geowaz|' +
    'Ponita|Gallopa|Flegmon|Lahmus|Magnetilo|Magneton|Porenta|Dodu|Dodri|Jurob|Jugong|Sleima|Sleimok|Muschas|Austos|Nebulak|Alpollo|Gengar|Onix|Traumato|' +
    'Hypno|Krabby|Kingler|Voltobal|Lektrobal|Owei|Kokowei|Tragosso|Knogga|Kicklee|Nockchan|Schlurp|Smogon|Smogmog|Rihorn|Rizeros|Chaneira|Tangela|Kangama|' +
    'Seeper|Seemon|Goldini|Golking|Sterndu|Starmie|Pantimos|Sichlor|Rossana|Elektek|Magmar|Pinsir|Tauros|Karpador|Garados|Lapras|Ditto|Evoli|Aquana|Blitza|' +
    'Flamara|Porygon|Amonitas|Amoroso|Kabuto|Kabutops|Aerodactyl|Relaxo|Arktos|Zapdos|Lavados|Dratini|Dragonir|Dragoran|Mewtu|Mew|Endivie|Lorblatt|Meganie|' +
    'Feurigel|Igelavar|Tornupto|Karnimani|Tyracroc|Impergator|Wiesor|Wiesenior|Hoothoot|Noctuh|Ledyba|Ledian|Webarak|Ariados|Iksbat|Lampi|Lanturn|Pichu|' +
    'Pii|Fluffeluff|Togepi|Togetic|Natu|Xatu|Voltilamm|Waaty|Ampharos|Blubella|Marill|Azumarill|Mogelbaum|Quaxo|Hoppspross|Hubelupf|Papungha|Griffel|' +
    'Sonnkern|Sonnflora|Yanma|Felino|Morlord|Psiana|Nachtara|Kramurx|Laschoking|Traunfugil|Icognito|Woingenau|Girafarig|Tannza|Forstellka|Dummisel|Skorgla|' +
    'Stahlos|Snubbull|Granbull|Baldorfish|Scherox|Pottrott|Skaraborn|Sniebel|Teddiursa|Ursaring|Schneckmag|Magcargo|Quiekel|Keifel|Corasonn|Remoraid|' +
    'Octillery|Botogel|Mantax|Panzaeron|Hunduster|Hundemon|Seedraking|Phanpy|Donphan|Porygon2|Damhirplex|Farbeagle|Rabauz|Kapoera|Kussilla|Elekid|Magby|' +
    'Miltank|Heiteira|Raikou|Entei|Suicune|Larvitar|Pupitar|Despotar|Lugia|Ho-Oh|Celebi|Geckarbor|Reptain|Gewaldro|Flemmli|Jungglut|Lohgock|Hydropi|' +
    'Moorabbel|Sumpex|Fiffyen|Magnayen|Zigzachs|Geradaks|Waumpel|Schaloko|Papinella|Panekon|Pudox|Loturzel|Lombrero|Kappalores|Samurzel|Blanas|Tengulist|' +
    'Schwalbini|Schwalboss|Wingull|Pelipper|Trasla|Kirlia|Guardevoir|Gehweiher|Maskeregen|Knilz|Kapilz|Bummelz|Muntier|Letarking|Nincada|Ninjask|Ninjatom|' +
    'Flurmel|Krakeelo|Krawumms|Makuhita|Hariyama|Azurill|Nasgnet|Eneco|Enekoro|Zobiris|Flunkifer|Stollunior|Stollrak|Stolloss|Meditie|Meditalis|Frizelbliz|' +
    'Voltenso|Plusle|Minun|Volbeat|Illumise|Roselia|Schluppuck|Schlukwech|Kanivanha|Tohaido|Wailmer|Wailord|Camaub|Camerupt|Qurtel|Spoink|Groink|Pandir|' +
    'Knacklion|Vibrava|Libelldra|Tuska|Noktuska|Wablu|Altaria|Sengo|Vipitis|Lunastein|Sonnfel|Schmerbe|Welsar|Krebscorps|Krebutack|Puppance|Lepumentas|' +
    'Liliep|Wielie|Anorith|Armaldo|Barschwa|Milotic|Formeo|Kecleon|Shuppet|Banette|Zwirrlicht|Zwirrklop|Tropius|Palimpalim|Absol|Isso|Schneppke|Firnontor|' +
    'Seemops|Seejong|Walraisa|Perlu|Aalabyss|Saganabyss|Relicanth|Liebiskus|Kindwurm|Draschel|Brutalanda|Tanhel|Metang|Metagross|Regirock|Regice|Registeel|' +
    'Latias|Latios|Kyogre|Groudon|Rayquaza|Jirachi|Deoxys|Chelast|Chelcarain|Chelterrar|Panflam|Panpyro|Panferno|Plinfa|Pliprin|Impoleon|Staralili|' +
    'Staravia|Staraptor|Bidiza|Bidifas|Zirpurze|Zirpeise|Sheinux|Luxio|Luxtra|Knospi|Roserade|Koknodon|Rameidon|Schilterus|Bollterus|Burmy|Burmadame|' +
    'Moterpel|Wadribie|Honweisel|Pachirisu|Bamelin|Bojelin|Kikugi|Kinoso|Schalellos|Gastrodon|Ambidiffel|Driftlon|Drifzepeli|Haspiror|Schlapor|Traunmagil|' +
    'Kramshef|Charmian|Shnurgarst|Klingplim|Skunkapuh|Skuntank|Bronzel|Bronzong|Mobai|Pantimimi|Wonneira|Plaudagei|Kryppuk|Kaumalat|Knarksel|Knakrack|' +
    'Mampfaxo|Riolu|Lucario|Hippopotas|Hippoterus|Pionskora|Piondragi|Glibunkel|Toxiquak|Venuflibis|Finneon|Lumineon|Mantirps|Shnebedeck|Rexblisar|' +
    'Snibunna|Magnezone|Schlurplek|Rihornior|Tangoloss|Elevoltek|Magbrant|Togekiss|Yanmega|Folipurba|Glaziola|Skorgro|Mamutel|Porygon-Z|Galagladi|' +
    'Voluminas|Zwirrfinst|Frosdedje|Rotom|Selfe|Vesprit|Tobutz|Dialga|Palkia|Heatran|Regigigas|Giratina|Cresselia|Phione|Manaphy|Darkrai|Shaymin|Arceus|' +
    'Victini|Serpifeu|Efoserp|Serpiroyal|Floink|Ferkokel|Flambirex|Ottaro|Zwottronin|Admurai|Nagelotz|Kukmarda|Yorkleff|Terribark|Bissbark|Felilou|' +
    'Kleoparda|Vegimak|Vegichita|Grillmak|Grillchita|Sodamak|Sodachita|Somniam|Somnivora|Dusselgurr|Navitaub|Fasasnob|Elezeba|Zebritz|Kiesling|Sedimantur|' +
    'Brockoloss|Fleknoil|Fletiamo|Rotomurf|Stalobor|Ohrdoch|Praktibalk|Strepoli|Meistagrif|Schallquap|Mebrana|Branawarz|Jiutesto|Karadonis|Strawickl|' +
    'Folikon|Matrifol|Toxiped|Rollum|Cerapendra|Waumboll|Elfun|Lilminip|Dressella|Barschuft|Ganovil|Rokkaiman|Rabigator|Flampion|Flampivian|Maracamba|' +
    'Lithomith|Castellith|Zurrokex|Irokex|Symvolara|Makabaja|Echnatoll|Galapaflos|Karippas|Flapteryx|Aeropteryx|Unratütox|Deponitox|Zorua|Zoroark|' +
    'Picochilla|Chillabell|Mollimorba|Hypnomorba|Morbitesse|Monozyto|Mitodos|Zytomega|Piccolente|Swaroness|Gelatini|Gelatroppo|Gelatwino|Sesokitz|' +
    'Kronjuwild|Emolga|Laukaps|Cavalanzas|Tarnpignon|Hutsassa|Quabbel|Apoquallyp|Mamolida|Wattzapf|Voltula|Kastadur|Tentantel|Klikk|Kliklak|Klikdiklak|' +
    'Zapplardin|Zapplalek|Zapplarang|Pygraulon|Megalon|Lichtel|Laternecto|Skelabra|Milza|Sharfax|Maxax|Petznief|Siberio|Frigometri|Schnuthelm|Hydragil|' +
    'Flunschlik|Lin-Fu|Wie-Shu|Shardrago|Golbit|Golgantes|Gladiantri|Caesurio|Bisofank|Geronimatz|Washakwil|Skallyk|Grypheldis|Furnifraß|Fermicula|Kapuno|' +
    'Duodino|Trikephalo|Ignivor|Ramoth|Kobalium|Terrakium|Viridium|Boreos|Voltolos|Reshiram|Zekrom|Demeteros|Kyurem|Keldeo|Meloetta|Genesect|Igamaro|' +
    'Igastarnish|Brigaron|Fynx|Rutena|Fennexis|Froxy|Amphizel|Quajutsu|Scoppel|Grebbit|Dartiri|Dartignis|Fiaro|Purmel|Puponcho|Vivillon|Leufeo|Pyroleo|' +
    'Flabébé|Floette|Florges|Mähikel|Chevrumm|Pam-Pam|Pandagro|Coiffwaff|Psiau|Psiaugon|Gramokles|Duokles|Durengard|Parfi|Parfinesse|Flauschling|Sabbaione|' +
    'Iscalar|Calamanero|Bithora|Thanathora|Algitt|Tandrak|Scampisto|Wummer|Eguana|Elezard|Balgoras|Monargoras|Amarino|Amagarga|Feelinara|Resladero|Dedenne|' +
    'Rocara|Viscora|Viscargot|Viscogon|Clavion|Paragoni|Trombork|Irrbis|Pumpdjinn|Arktip|Arktilas|eF-eM|UHaFnir|Xerneas|Yveltal|Zygarde|Diancie|Hoopa|' +
    'Volcanion|Bauz|Arboretoss|Silvarro|Flamiau|Miezunder|Fuegro|Robball|Marikeck|Primarene|Peppeck|Trompeck|Tukanon|Mangunior|Manguspektor|Mabula|Akkup|' +
    'Donarion|Krabbox|Krawell|Choreogel|Wommel|Bandelby|Wuffels|Wolwerock|Lusardin|Garstella|Aggrostella|Pampuli|Pampross|Araqua|Aranestro|Imantis|' +
    'Mantidea|Bubungus|Lamellux|Molunk|Amfira|Velursi|Kosturso|Frubberl|Frubaila|Fruyal|Curelei|Kommandutan|Quartermak|Reißlaus|Tectass|Sankabuh|Colossand|' +
    'Gufa|Typ:Null|Amigento|Meteno|Koalelu|Tortunator|Togedemaru|Mimigma|Knirfish|Sen-Long|Moruda|Miniras|Mediras|Grandiras|Kapu-Riki|Kapu-Fala|Kapu-Toro|' +
    'Kapu-Kime|Cosmog|Cosmovum|Solgaleo|Lunala|Anego|Masskito|Schabelle|Voltriant|Kaguron|Katagami|Schlingking|Necrozma|Magearna|Marshadow|Venicro|Agoyon|' +
    'Muramura|Kopplosio|Zeraora|Meltan|Melmetal|Chimpep|Chimstix|Gortrom|Hopplo|Kickerlo|Liberlo|Memmeon|Phlegleon|Intelleon|Raffel|Schlaraffel|Meikro|' +
    'Kranoviz|Krarmor|Sensect|Keradar|Maritellit|Kleptifux|Gaunux|Cottini|Cottomi|Wolly|Zwollock|Kamehaps|Kamalm|Voldi|Bellektro|Klonkett|Wagong|' +
    'Montecarbo|Knapfel|Drapfel|Schlapfel|Salanga|Sanaconda|Urgl|Pikuda|Barrakiefa|Toxel|Riffex|Thermopod|Infernopod|Klopptopus|Kaocto|Fatalitee|Mortipot|' +
    'Brimova|Brimano|Silembrim|Bähmon|Pelzebub|Olangaar|Barrikadax|Mauzinger|Gorgasonn|Lauchzelot|Pantifrost|Oghnatoll|Hokumil|Pokusan|Legios|Britzigel|' +
    'Snomnom|Mottineva|Humanolith|Kubuin|Servol|Morpeko|Kupfanti|Patinaraja|Lectragon|Lecryodon|Pescragon|Pescryodon|Duraludon|Grolldra|Phandra|Katapuldra|' +
    'Zacian|Zamazenta|Endynalos|Dakuma|Wulaosu|Zarude|Regieleki|Regidrago|Polaross|Phantoross|Coronospa|Damythir|Axantor|Ursaluna|Salmagnis|Snieboss|' +
    'Myriador|Cupidos|Felori|Feliospa|Maskagato|Krokel|Lokroko|Skelokrok|Kwaks|Fuentente|Bailonda|Ferkuli|Fragrunz|Tarundel|Spinsidias|Micrick|Lextremo|' +
    'Pamo|Pamamo|Pamomamo|Zwieps|Famieps|Hefel|Backel|Olini|Olivinio|Olithena|Krawalloro|Geosali|Sedisal|Saltigant|Knarbon|Crimanzo|Azugladis|Blipp|' +
    'Wampitz|Voltrel|Voltrean|Mobtiff|Mastifioso|Sproxi|Affiti|Weherba|Horrerba|Tentagra|Tenterra|Klibbe|Chilingel|Halupenjo|Relluk|Skarabaks|Flattutu|' +
    'Psiopatra|Forgita|Tafforgita|Granforgita|Schligda|Schligdri|Adebom|Normifin|Delfinator|Knattox|Knattatox|Mopex|Schlurm|Lumispross|Lumiflora|Gruff|' +
    'Friedwuff|Flaminkno|Flaniwal|Kolowal|Agiluza|Heerashai|Nigiragi|Epitaff|Suelord|Farigiraf|Dummimisel|Gladimperio|Riesenzahn|Brüllschweif|Wutpilz|' +
    'Flatterhaar|Kriechflügel|Sandfell|Eisenrad|Eisenbündel|Eisenhand|Eisenhals|Eisenfalter|Eisendorn|Frospino|Cryospino|Espinodon|Gierspenst|Monetigo|' +
    'Chongjian|Baojian|Dinglu|Yuyu|Donnersichel|Eisenkrieger|Koraidon|Miraidon|Windewoge|Eisenblatt|Sirapfel|Mortcha|Fatalitcha|Boninu|Benesaru|Beatori|' +
    'Ogerpon|Briduradon|Hydrapfel|Keilflamme|Furienblitz|Eisenfels|Eisenhaupt|Terapagos|Infamomo'
).split('|');

// i18n-ignore: proper names
const JA = (
    'フシギダネ|フシギソウ|フシギバナ|ヒトカゲ|リザード|リザードン|ゼニガメ|カメール|カメックス|キャタピー|トランセル|バタフリー|ビードル|コクーン|スピアー|ポッポ|ピジョン|ピジョット|コラッタ|ラッタ|オニスズメ|オニドリル|アーボ|アーボック|ピカチュウ|ライチュウ|サンド|' +
    'サンドパン|ニドラン♀|ニドリーナ|ニドクイン|ニドラン♂|ニドリーノ|ニドキング|ピッピ|ピクシー|ロコン|キュウコン|プリン|プクリン|ズバット|ゴルバット|ナゾノクサ|クサイハナ|ラフレシア|パラス|パラセクト|コンパン|モルフォン|ディグダ|ダグトリオ|ニャース|ペルシアン|コダック|' +
    'ゴルダック|マンキー|オコリザル|ガーディ|ウインディ|ニョロモ|ニョロゾ|ニョロボン|ケーシィ|ユンゲラー|フーディン|ワンリキー|ゴーリキー|カイリキー|マダツボミ|ウツドン|ウツボット|メノクラゲ|ドククラゲ|イシツブテ|ゴローン|ゴローニャ|ポニータ|ギャロップ|ヤドン|ヤドラン|コイル|' +
    'レアコイル|カモネギ|ドードー|ドードリオ|パウワウ|ジュゴン|ベトベター|ベトベトン|シェルダー|パルシェン|ゴース|ゴースト|ゲンガー|イワーク|スリープ|スリーパー|クラブ|キングラー|ビリリダマ|マルマイン|タマタマ|ナッシー|カラカラ|ガラガラ|サワムラー|エビワラー|ベロリンガ|' +
    'ドガース|マタドガス|サイホーン|サイドン|ラッキー|モンジャラ|ガルーラ|タッツー|シードラ|トサキント|アズマオウ|ヒトデマン|スターミー|バリヤード|ストライク|ルージュラ|エレブー|ブーバー|カイロス|ケンタロス|コイキング|ギャラドス|ラプラス|メタモン|イーブイ|シャワーズ|サンダース|' +
    'ブースター|ポリゴン|オムナイト|オムスター|カブト|カブトプス|プテラ|カビゴン|フリーザー|サンダー|ファイヤー|ミニリュウ|ハクリュー|カイリュー|ミュウツー|ミュウ|チコリータ|ベイリーフ|メガニウム|ヒノアラシ|マグマラシ|バクフーン|ワニノコ|アリゲイツ|オーダイル|オタチ|オオタチ|' +
    'ホーホー|ヨルノズク|レディバ|レディアン|イトマル|アリアドス|クロバット|チョンチー|ランターン|ピチュー|ピィ|ププリン|トゲピー|トゲチック|ネイティ|ネイティオ|メリープ|モココ|デンリュウ|キレイハナ|マリル|マリルリ|ウソッキー|ニョロトノ|ハネッコ|ポポッコ|ワタッコ|エイパム|' +
    'ヒマナッツ|キマワリ|ヤンヤンマ|ウパー|ヌオー|エーフィ|ブラッキー|ヤミカラス|ヤドキング|ムウマ|アンノーン|ソーナンス|キリンリキ|クヌギダマ|フォレトス|ノコッチ|グライガー|ハガネール|ブルー|グランブル|ハリーセン|ハッサム|ツボツボ|ヘラクロス|ニューラ|ヒメグマ|リングマ|' +
    'マグマッグ|マグカルゴ|ウリムー|イノムー|サニーゴ|テッポウオ|オクタン|デリバード|マンタイン|エアームド|デルビル|ヘルガー|キングドラ|ゴマゾウ|ドンファン|ポリゴン２|オドシシ|ドーブル|バルキー|カポエラー|ムチュール|エレキッド|ブビィ|ミルタンク|ハピナス|ライコウ|エンテイ|' +
    'スイクン|ヨーギラス|サナギラス|バンギラス|ルギア|ホウオウ|セレビィ|キモリ|ジュプトル|ジュカイン|アチャモ|ワカシャモ|バシャーモ|ミズゴロウ|ヌマクロー|ラグラージ|ポチエナ|グラエナ|ジグザグマ|マッスグマ|ケムッソ|カラサリス|アゲハント|マユルド|ドクケイル|ハスボー|ハスブレロ|' +
    'ルンパッパ|タネボー|コノハナ|ダーテング|スバメ|オオスバメ|キャモメ|ペリッパー|ラルトス|キルリア|サーナイト|アメタマ|アメモース|キノココ|キノガッサ|ナマケロ|ヤルキモノ|ケッキング|ツチニン|テッカニン|ヌケニン|ゴニョニョ|ドゴーム|バクオング|マクノシタ|ハリテヤマ|ルリリ|' +
    'ノズパス|エネコ|エネコロロ|ヤミラミ|クチート|ココドラ|コドラ|ボスゴドラ|アサナン|チャーレム|ラクライ|ライボルト|プラスル|マイナン|バルビート|イルミーゼ|ロゼリア|ゴクリン|マルノーム|キバニア|サメハダー|ホエルコ|ホエルオー|ドンメル|バクーダ|コータス|バネブー|ブーピッグ|' +
    'パッチール|ナックラー|ビブラーバ|フライゴン|サボネア|ノクタス|チルット|チルタリス|ザングース|ハブネーク|ルナトーン|ソルロック|ドジョッチ|ナマズン|ヘイガニ|シザリガー|ヤジロン|ネンドール|リリーラ|ユレイドル|アノプス|アーマルド|ヒンバス|ミロカロス|ポワルン|カクレオン|' +
    'カゲボウズ|ジュペッタ|ヨマワル|サマヨール|トロピウス|チリーン|アブソル|ソーナノ|ユキワラシ|オニゴーリ|タマザラシ|トドグラー|トドゼルガ|パールル|ハンテール|サクラビス|ジーランス|ラブカス|タツベイ|コモルー|ボーマンダ|ダンバル|メタング|メタグロス|レジロック|レジアイス|' +
    'レジスチル|ラティアス|ラティオス|カイオーガ|グラードン|レックウザ|ジラーチ|デオキシス|ナエトル|ハヤシガメ|ドダイトス|ヒコザル|モウカザル|ゴウカザル|ポッチャマ|ポッタイシ|エンペルト|ムックル|ムクバード|ムクホーク|ビッパ|ビーダル|コロボーシ|コロトック|コリンク|ルクシオ|' +
    'レントラー|スボミー|ロズレイド|ズガイドス|ラムパルド|タテトプス|トリデプス|ミノムッチ|ミノマダム|ガーメイル|ミツハニー|ビークイン|パチリス|ブイゼル|フローゼル|チェリンボ|チェリム|カラナクシ|トリトドン|エテボース|フワンテ|フワライド|ミミロル|ミミロップ|ムウマージ|ドンカラス|' +
    'ニャルマー|ブニャット|リーシャン|スカンプー|スカタンク|ドーミラー|ドータクン|ウソハチ|マネネ|ピンプク|ペラップ|ミカルゲ|フカマル|ガバイト|ガブリアス|ゴンベ|リオル|ルカリオ|ヒポポタス|カバルドン|スコルピ|ドラピオン|グレッグル|ドクロッグ|マスキッパ|ケイコウオ|ネオラント|' +
    'タマンタ|ユキカブリ|ユキノオー|マニューラ|ジバコイル|ベロベルト|ドサイドン|モジャンボ|エレキブル|ブーバーン|トゲキッス|メガヤンマ|リーフィア|グレイシア|グライオン|マンムー|ポリゴンＺ|エルレイド|ダイノーズ|ヨノワール|ユキメノコ|ロトム|ユクシー|エムリット|アグノム|ディアルガ|' +
    'パルキア|ヒードラン|レジギガス|ギラティナ|クレセリア|フィオネ|マナフィ|ダークライ|シェイミ|アルセウス|ビクティニ|ツタージャ|ジャノビー|ジャローダ|ポカブ|チャオブー|エンブオー|ミジュマル|フタチマル|ダイケンキ|ミネズミ|ミルホッグ|ヨーテリー|ハーデリア|ムーランド|チョロネコ|' +
    'レパルダス|ヤナップ|ヤナッキー|バオップ|バオッキー|ヒヤップ|ヒヤッキー|ムンナ|ムシャーナ|マメパト|ハトーボー|ケンホロウ|シママ|ゼブライカ|ダンゴロ|ガントル|ギガイアス|コロモリ|ココロモリ|モグリュー|ドリュウズ|タブンネ|ドッコラー|ドテッコツ|ローブシン|オタマロ|ガマガル|' +
    'ガマゲロゲ|ナゲキ|ダゲキ|クルミル|クルマユ|ハハコモリ|フシデ|ホイーガ|ペンドラー|モンメン|エルフーン|チュリネ|ドレディア|バスラオ|メグロコ|ワルビル|ワルビアル|ダルマッカ|ヒヒダルマ|マラカッチ|イシズマイ|イワパレス|ズルッグ|ズルズキン|シンボラー|デスマス|デスカーン|' +
    'プロトーガ|アバゴーラ|アーケン|アーケオス|ヤブクロン|ダストダス|ゾロア|ゾロアーク|チラーミィ|チラチーノ|ゴチム|ゴチミル|ゴチルゼル|ユニラン|ダブラン|ランクルス|コアルヒー|スワンナ|バニプッチ|バニリッチ|バイバニラ|シキジカ|メブキジカ|エモンガ|カブルモ|シュバルゴ|タマゲタケ|' +
    'モロバレル|プルリル|ブルンゲル|ママンボウ|バチュル|デンチュラ|テッシード|ナットレイ|ギアル|ギギアル|ギギギアル|シビシラス|シビビール|シビルドン|リグレー|オーベム|ヒトモシ|ランプラー|シャンデラ|キバゴ|オノンド|オノノクス|クマシュン|ツンベアー|フリージオ|チョボマキ|' +
    'アギルダー|マッギョ|コジョフー|コジョンド|クリムガン|ゴビット|ゴルーグ|コマタナ|キリキザン|バッフロン|ワシボン|ウォーグル|バルチャイ|バルジーナ|クイタラン|アイアント|モノズ|ジヘッド|サザンドラ|メラルバ|ウルガモス|コバルオン|テラキオン|ビリジオン|トルネロス|ボルトロス|' +
    'レシラム|ゼクロム|ランドロス|キュレム|ケルディオ|メロエッタ|ゲノセクト|ハリマロン|ハリボーグ|ブリガロン|フォッコ|テールナー|マフォクシー|ケロマツ|ゲコガシラ|ゲッコウガ|ホルビー|ホルード|ヤヤコマ|ヒノヤコマ|ファイアロー|コフキムシ|コフーライ|ビビヨン|シシコ|カエンジシ|' +
    'フラベベ|フラエッテ|フラージェス|メェークル|ゴーゴート|ヤンチャム|ゴロンダ|トリミアン|ニャスパー|ニャオニクス|ヒトツキ|ニダンギル|ギルガルド|シュシュプ|フレフワン|ペロッパフ|ペロリーム|マーイーカ|カラマネロ|カメテテ|ガメノデス|クズモー|ドラミドロ|ウデッポウ|ブロスター|' +
    'エリキテル|エレザード|チゴラス|ガチゴラス|アマルス|アマルルガ|ニンフィア|ルチャブル|デデンネ|メレシー|ヌメラ|ヌメイル|ヌメルゴン|クレッフィ|ボクレー|オーロット|バケッチャ|パンプジン|カチコール|クレベース|オンバット|オンバーン|ゼルネアス|イベルタル|ジガルデ|ディアンシー|' +
    'フーパ|ボルケニオン|モクロー|フクスロー|ジュナイパー|ニャビー|ニャヒート|ガオガエン|アシマリ|オシャマリ|アシレーヌ|ツツケラ|ケララッパ|ドデカバシ|ヤングース|デカグース|アゴジムシ|デンヂムシ|クワガノン|マケンカニ|ケケンカニ|オドリドリ|アブリー|アブリボン|イワンコ|ルガルガン|' +
    'ヨワシ|ヒドイデ|ドヒドイデ|ドロバンコ|バンバドロ|シズクモ|オニシズクモ|カリキリ|ラランテス|ネマシュ|マシェード|ヤトウモリ|エンニュート|ヌイコグマ|キテルグマ|アマカジ|アママイコ|アマージョ|キュワワー|ヤレユータン|ナゲツケサル|コソクムシ|グソクムシャ|スナバァ|シロデスナ|' +
    'ナマコブシ|タイプ：ヌル|シルヴァディ|メテノ|ネッコアラ|バクガメス|トゲデマル|ミミッキュ|ハギギシリ|ジジーロン|ダダリン|ジャラコ|ジャランゴ|ジャラランガ|カプ・コケコ|カプ・テテフ|カプ・ブルル|カプ・レヒレ|コスモッグ|コスモウム|ソルガレオ|ルナアーラ|ウツロイド|マッシブーン|' +
    'フェローチェ|デンジュモク|テッカグヤ|カミツルギ|アクジキング|ネクロズマ|マギアナ|マーシャドー|ベベノム|アーゴヨン|ツンデツンデ|ズガドーン|ゼラオラ|メルタン|メルメタル|サルノリ|バチンキー|ゴリランダー|ヒバニー|ラビフット|エースバーン|メッソン|ジメレオン|インテレオン|' +
    'ホシガリス|ヨクバリス|ココガラ|アオガラス|アーマーガア|サッチムシ|レドームシ|イオルブ|クスネ|フォクスライ|ヒメンカ|ワタシラガ|ウールー|バイウールー|カムカメ|カジリガメ|ワンパチ|パルスワン|タンドン|トロッゴン|セキタンザン|カジッチュ|アップリュー|タルップル|スナヘビ|' +
    'サダイジャ|ウッウ|サシカマス|カマスジョー|エレズン|ストリンダー|ヤクデ|マルヤクデ|タタッコ|オトスパス|ヤバチャ|ポットデス|ミブリム|テブリム|ブリムオン|ベロバー|ギモー|オーロンゲ|タチフサグマ|ニャイキング|サニゴーン|ネギガナイト|バリコオル|デスバーン|マホミル|マホイップ|' +
    'タイレーツ|バチンウニ|ユキハミ|モスノウ|イシヘンジン|コオリッポ|イエッサン|モルペコ|ゾウドウ|ダイオウドウ|パッチラゴン|パッチルドン|ウオノラゴン|ウオチルドン|ジュラルドン|ドラメシヤ|ドロンチ|ドラパルト|ザシアン|ザマゼンタ|ムゲンダイナ|ダクマ|ウーラオス|ザルード|レジエレキ|' +
    'レジドラゴ|ブリザポス|レイスポス|バドレックス|アヤシシ|バサギリ|ガチグマ|イダイトウ|オオニューラ|ハリーマン|ラブトロス|ニャオハ|ニャローテ|マスカーニャ|ホゲータ|アチゲータ|ラウドボーン|クワッス|ウェルカモ|ウェーニバル|グルトン|パフュートン|タマンチュラ|ワナイダー|マメバッタ|' +
    'エクスレッグ|パモ|パモット|パーモット|ワッカネズミ|イッカネズミ|パピモッチ|バウッツェル|ミニーブ|オリーニョ|オリーヴァ|イキリンコ|コジオ|ジオヅム|キョジオーン|カルボウ|グレンアルマ|ソウブレイズ|ズピカ|ハラバリー|カイデン|タイカイデン|オラチフ|マフィティフ|シルシュルー|' +
    'タギングル|アノクサ|アノホラグサ|ノノクラゲ|リククラゲ|ガケガニ|カプサイジ|スコヴィラン|シガロコ|ベラカス|ヒラヒナ|クエスパトラ|カヌチャン|ナカヌチャン|デカヌチャン|ウミディグダ|ウミトリオ|オトシドリ|ナミイルカ|イルカマン|ブロロン|ブロロローム|モトトカゲ|ミミズズ|キラーメ|' +
    'キラフロル|ボチ|ハカドッグ|カラミンゴ|アルクジラ|ハルクジラ|ミガルーサ|ヘイラッシャ|シャリタツ|コノヨザル|ドオー|リキキリン|ノココッチ|ドドゲザン|イダイナキバ|サケブシッポ|アラブルタケ|ハバタクカミ|チヲハウハネ|スナノケガワ|テツノワダチ|テツノツツミ|テツノカイナ|テツノコウベ|' +
    'テツノドクガ|テツノイバラ|セビエ|セゴール|セグレイブ|コレクレー|サーフゴー|チオンジェン|パオジアン|ディンルー|イーユイ|トドロクツキ|テツノブジン|コライドン|ミライドン|ウネルミナモ|テツノイサハ|カミッチュ|チャデス|ヤバソチャ|イイネイヌ|マシマシラ|キチキギス|オーガポン|' +
    'ブリジュラス|カミツオロチ|ウガツホムラ|タケルライコ|テツノイワオ|テツノカシラ|テラパゴス|モモワロウ'
).split('|');

const fold = (text) => String(text || '').normalize('NFKC').toLowerCase();

const byLength = (names) => names.map((name, i) => ({ dex: i + 1, name, key: fold(name) })).filter((x) => x.key).sort((a, b) => b.key.length - a.key.length);
const LONGEST_DE = byLength(DE);
const LONGEST_JA = byLength(JA);

const LETTER = /[\p{L}\p{N}]/u;

/** The Dex number of the Pokémon a German card name names ("Team Rockets Lavados-ex", "Galar-Lavados V"), or null. */
function dexOfGerman(cardName) {
    const text = fold(cardName);
    for (const { dex, key } of LONGEST_DE) {
        const at = text.indexOf(key);
        if (at < 0) continue;
        const before = at === 0 ? '' : text[at - 1];
        const after = text[at + key.length] || '';
        if (!LETTER.test(before) && !LETTER.test(after)) return dex;
    }
    return null;
}

// i18n-ignore: forms of a Pokémon as the German cards print them
const JA_FORMS = [['アローラ', 'Alola-'], ['ガラル', 'Galar-'], ['ヒスイ', 'Hisui-'], ['パルデア', 'Paldea-'], ['メガ', 'Mega-']];
const JA_SUFFIX = /^(ex|EX|GX|VMAX|VSTAR|V-UNION|V|BREAK|LV\.X)/;
const GERMAN_SUFFIX = { ex: '-ex', EX: '-EX', GX: '-GX' };

/**
 * { dex, name } of the Pokémon a Japanese card name names, or null. The name has to start the text, or follow a form
 * (ガラル), an owner (ロケット団の) or a blank: キャンプファイヤー (a trainer card) is no ファイヤー (Lavados).
 */
function pokemonOfJapanese(cardName) {
    const text = String(cardName || '').normalize('NFKC');
    const lower = text.toLowerCase();
    for (const { dex, key } of LONGEST_JA) {
        const at = lower.indexOf(key);
        if (at < 0) continue;
        const before = text.slice(0, at).trimEnd();
        const form = JA_FORMS.find(([ja]) => before.endsWith(ja));
        if (before && !form && !before.endsWith('の') && !/\s$/.test(text.slice(0, at))) continue;
        const rest = text.slice(at + key.length).trim();
        if (rest && !JA_SUFFIX.test(rest) && !/^[(（&＆]/.test(rest)) continue;
        const suffix = JA_SUFFIX.exec(rest)?.[1];
        return { dex, name: `${form ? form[1] : ''}${DE[dex - 1]}${suffix ? GERMAN_SUFFIX[suffix] || ` ${suffix}` : ''}` };
    }
    return null;
}

const germanName = (dex) => DE[Number(dex) - 1] || null;

module.exports = { dexOfGerman, pokemonOfJapanese, germanName };
