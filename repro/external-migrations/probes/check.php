<?php
require '/wordpress/wp-load.php';
wp_set_current_user(1);
update_option('elementor_experiment-e_atomic_elements','active');
foreach (['plain','static','site-logo','post-featured-image'] as $tag) {
  $id=wp_insert_post(['post_type'=>'page','post_title'=>'fixture','post_status'=>'publish']);
  update_post_meta($id,'_elementor_edit_mode','builder');
  update_post_meta($id,'_elementor_template_type','wp-page');
  $heading=['id'=>'abc1234','elType'=>'widget','widgetType'=>'e-paragraph','settings'=>[],'elements'=>[]];
  $image=['id'=>'abc1235','elType'=>'widget','widgetType'=>'e-image','settings'=>[],'elements'=>[]];
  if ($tag !== 'plain') {
    $static=['$$type'=>'image-src','value'=>['url'=>['$$type'=>'url','value'=>'https://example.org/a.png']]];
    $src= $tag==='static'?$static:\Elementor\Modules\Mcp\Abilities\Dynamic_Tag_Llm_Resolver::resolve(['name'=>$tag,'settings'=>[]]);
    $image['settings']['image']=['$$type'=>'image','value'=>['src'=>$src,'size'=>['$$type'=>'string','value'=>'full']]];
  }
  update_post_meta($id,'_elementor_data',wp_slash(wp_json_encode([$heading,$image])));
  try {
   $r=(new \Elementor\Modules\Mcp\Abilities\Manage_Elements_Ability())->execute(['post_id'=>$id,'operations'=>[['action'=>'update','element_id'=>'abc1234','settings'=>['paragraph'=>'Pilot']]]]);
   $result=is_wp_error($r)?$r->get_error_message():$r;
  }catch(Throwable $e){$result=$e->getMessage();}
  file_put_contents('/pilot/result',json_encode([$tag,$result])."\n",FILE_APPEND);
}
